// Test doubles: a scripted ProcessRunner and app dependencies without docker.
import { Docker } from "../src/domain/docker"
import type { Instance } from "../src/domain/instances"
import type { ProcessRunner, RunOptions, RunResult, StreamHandle } from "../src/domain/process"
import { createManagerStore } from "../src/state/store"
import type { AppDeps, InstanceDetails } from "../src/app/context"
import type { LegacyAction } from "../src/domain/legacy"
import { ModService } from "../src/domain/modservice"
import { PythonBridge } from "../src/domain/python"
import { RconError, type PlayersResult, type RconAction, type RconClient, type RconPlayer, type RconResult } from "../src/domain/rcon"

export type Call = { cmd: string[]; opts?: RunOptions }

/** Answers `docker ps` from psText, records every other call, lets tests emit docker events. */
export class FakeRunner implements ProcessRunner {
  calls: Call[] = []
  psText = ""
  composeResult: RunResult = { code: 0, stdout: "", stderr: "" }
  composeOutput: string[] = []
  /** Answers of lib/*.py modules by file name, e.g. "mod_status.py". */
  python: Record<string, RunResult> = {}
  /** Output lines and result of `docker exec`. */
  execOutput: string[] = []
  execResult: RunResult = { code: 0, stdout: "", stderr: "" }
  /** Set to hold compose calls until release() is called. */
  hold = false
  private held: (() => void)[] = []
  private eventListeners: ((line: string) => void)[] = []
  private statsListeners: ((line: string) => void)[] = []
  private endStream: (() => void)[] = []

  /** Answers any command first when set; undefined falls through to the defaults below. */
  answer?: (cmd: string[], opts?: RunOptions) => RunResult | undefined

  async run(cmd: string[], opts?: RunOptions): Promise<RunResult> {
    this.calls.push({ cmd, opts })
    const custom = this.answer?.(cmd, opts)
    if (custom) return custom
    if (cmd[1] === "ps") return { code: 0, stdout: this.psText, stderr: "" }
    if (cmd[0] === "python3") {
      const script = cmd[1]?.split("/").at(-1) ?? ""
      return this.python[script] ?? { code: 1, stdout: "", stderr: `${script}: no fake answer` }
    }
    if (cmd[1] === "exec") {
      for (const line of this.execOutput) opts?.onLine?.(line)
      return this.execResult
    }
    if (cmd[1] === "compose") {
      if (this.hold) await new Promise<void>((resolve) => this.held.push(resolve))
      for (const line of this.composeOutput) opts?.onLine?.(line)
      return this.composeResult
    }
    return { code: 0, stdout: "", stderr: "" }
  }

  /** Lines a `docker logs` or `tail` stream sends right away, by the command's first two words. */
  streamOutput: Record<string, string[]> = {}

  stream(cmd: string[], onLine: (line: string) => void): StreamHandle {
    this.calls.push({ cmd })
    const scripted = this.streamOutput[`${cmd[0]?.split("/").at(-1)} ${cmd[1]}`] ?? this.streamOutput[cmd[0]?.split("/").at(-1) ?? ""]
    if (scripted) {
      queueMicrotask(() => scripted.forEach(onLine))
      return { stop() {}, done: new Promise<number>(() => {}) }
    }
    const listeners = cmd[1] === "stats" ? this.statsListeners : this.eventListeners
    listeners.push(onLine)
    let finish!: (code: number) => void
    const done = new Promise<number>((resolve) => (finish = resolve))
    this.endStream.push(() => finish(1))
    const stop = () => {
      const index = listeners.indexOf(onLine)
      if (index >= 0) listeners.splice(index, 1)
      finish(0)
    }
    return { stop, done }
  }

  emit(line: string) {
    for (const listener of this.eventListeners) listener(line)
  }

  /** Sends a `docker stats` line to the running stats streams. */
  emitStats(line: string) {
    for (const listener of this.statsListeners) listener(line)
  }

  statsStreams() {
    return this.statsListeners.length
  }

  /** Ends the running `docker events` streams as if the daemon restarted. */
  dropStreams() {
    this.endStream.splice(0).forEach((end) => end())
  }

  release() {
    this.held.splice(0).forEach((resolve) => resolve())
  }

  composeCalls() {
    return this.calls.filter((c) => c.cmd[1] === "compose")
  }

  pythonCalls(script: string) {
    return this.calls.filter((c) => c.cmd[0] === "python3" && c.cmd[1]?.endsWith(`/${script}`))
  }
}

export function instance(name: string, extra: Partial<Instance> = {}): Instance {
  return { name, dir: `/servers/${name}`, container: `dayz-${name}`, port: "2302", queryPort: "27016", hostNetwork: true, ...extra }
}

export const NO_DETAILS: InstanceDetails = {
  mods: { mods: [], enabled: 0, needsSync: false, updateCount: 0 },
  hostname: null,
}

/** Scripted RCON: answers per action or command, every call recorded. */
export class FakeRcon implements RconClient {
  calls: { action?: RconAction; args?: string[]; command?: string }[] = []
  results: Partial<Record<RconAction, RconResult>> = {}
  playerList: RconPlayer[] = []
  answers: Record<string, string> = {}
  /** Thrown by every call when set (RCON not set up, container down). */
  failure: string | null = null

  async action(action: RconAction, args: string[] = []): Promise<RconResult> {
    this.calls.push({ action, args })
    if (this.failure) throw new RconError(this.failure)
    return this.results[action] ?? { success: true, response: `${action} done`, error: null }
  }
  async players(): Promise<PlayersResult> {
    this.calls.push({ action: "players" })
    if (this.failure) throw new RconError(this.failure)
    return { count: this.playerList.length, players: this.playerList, error: null }
  }
  async command(command: string): Promise<string> {
    this.calls.push({ command })
    if (this.failure) throw new RconError(this.failure)
    return this.answers[command] ?? ""
  }
}

export type FakeApp = {
  deps: AppDeps
  runner: FakeRunner
  legacy: { action: LegacyAction; instance?: string; modId?: string }[]
  /** Exit code the fake classic screens answer with, per action. */
  legacyCodes: Partial<Record<LegacyAction, number>>
  /** Steam answers for mod names: id -> title. */
  steamNames: Record<string, string>
  quits: number
  /** Exit code of the last quit() */
  quitCode?: number
  /** Commands handed the terminal (nano, docker exec -it). */
  terminal: string[][]
  /** Exit code of the next terminal commands. */
  terminalCode: number
  rcon: FakeRcon
  /** Steam64 ID -> display name for steamName(). */
  steamProfiles: Record<string, string>
}

export type FakeAppOptions = { nameCacheFile?: string; rulesFile?: string }

export function fakeApp(instances: Instance[], details: InstanceDetails = NO_DETAILS, options: FakeAppOptions = {}): FakeApp {
  const runner = new FakeRunner()
  const docker = new Docker(runner)
  const python = new PythonBridge(runner, "/app/lib")
  const fake: FakeApp = {
    runner,
    legacy: [],
    legacyCodes: {},
    steamNames: {},
    quits: 0,
    terminal: [],
    terminalCode: 0,
    rcon: new FakeRcon(),
    steamProfiles: {},
    deps: undefined as unknown as AppDeps,
  }
  fake.deps = {
    runner,
    docker,
    python,
    paths: {
      appDir: "/app", libDir: "/app/lib", serversRoot: "/servers", managerData: "/app/data",
      modNameCache: options.nameCacheFile ?? "/app/data/names", rulesFile: options.rulesFile ?? "/app/data/rules.json",
    },
    openTerminal: async (cmd) => {
      fake.terminal.push(cmd)
      return fake.terminalCode
    },
    store: createManagerStore({
      docker,
      scanInstances: async () => instances,
      eventDebounceMs: 1,
      reconnectMs: 1,
    }),
    loadDetails: async () => details,
    openLegacy: async (action, inst, modId) => {
      fake.legacy.push(modId ? { action, instance: inst?.name, modId } : { action, instance: inst?.name })
      return fake.legacyCodes[action] ?? 0
    },
    modService: (inst) => new ModService({
      dir: inst.dir,
      container: inst.container,
      python,
      docker,
      nameCacheFile: options.nameCacheFile ?? `${inst.dir}/.names`,
      rulesFile: options.rulesFile ?? `${inst.dir}/.rules.json`,
      fetch: async (_url, init) => ({ ok: true, json: async () => steamAnswer(fake.steamNames, init) }),
    }),
    watchStats: (inst, onSample) => docker.watchStats(inst.container, onSample),
    rcon: () => fake.rcon,
    steamName: async (id) => fake.steamProfiles[id] ?? id.slice(-6),
    release: null,
    quit: (code) => {
      fake.quits++
      fake.quitCode = code
    },
  }
  return fake
}

/** GetPublishedFileDetails answer for the IDs in the request form. */
function steamAnswer(names: Record<string, string>, init: RequestInit) {
  const form = init.body as URLSearchParams
  const ids = [...form.entries()].filter(([key]) => key.startsWith("publishedfileids")).map(([, id]) => id)
  const details = ids.filter((id) => names[id]).map((id) => ({ publishedfileid: id, title: names[id] }))
  return { response: { publishedfiledetails: details } }
}

export const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))

/** What the frame helpers need of a testRender setup. */
export type FrameSource = { renderOnce(): Promise<void>; captureCharFrame(): string }

const WAIT_MS = 4000 // upper bound for one step on a slow CI runner; fast machines return at once

/** The current frame once FOUND holds, or once it stopped changing for STABLE_MS (when given), or after WAIT_MS.
 *  Tests wait for state, not for fixed times: a fixed tick is too short on a busy CI runner. */
export async function waitFrame(t: FrameSource, found: (text: string) => boolean, stableMs?: number): Promise<string> {
  const end = Date.now() + WAIT_MS
  let text = ""
  let since = Date.now()
  for (;;) {
    await tick(15)
    await t.renderOnce()
    const next = t.captureCharFrame()
    if (next !== text) since = Date.now()
    text = next
    if (found(text) || Date.now() >= end || (stableMs !== undefined && Date.now() - since >= stableMs)) return text
  }
}

/** The frame after at least MIN_MS, once nothing changed for a moment (async work done, dialog open). */
export async function settledFrame(t: FrameSource, minMs = 30): Promise<string> {
  await tick(minMs)
  return waitFrame(t, () => false, 60)
}
