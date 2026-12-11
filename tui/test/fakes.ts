// Test doubles: a scripted ProcessRunner and app dependencies without docker.
import { Docker } from "../src/domain/docker"
import type { Instance } from "../src/domain/instances"
import type { ProcessRunner, RunOptions, RunResult, StreamHandle } from "../src/domain/process"
import { createManagerStore } from "../src/state/store"
import type { AppDeps, InstanceDetails } from "../src/app/context"
import type { LegacyAction } from "../src/domain/legacy"

export type Call = { cmd: string[]; opts?: RunOptions }

/** Answers `docker ps` from psText, records every other call, lets tests emit docker events. */
export class FakeRunner implements ProcessRunner {
  calls: Call[] = []
  psText = ""
  composeResult: RunResult = { code: 0, stdout: "", stderr: "" }
  composeOutput: string[] = []
  /** Set to hold compose calls until release() is called. */
  hold = false
  private held: (() => void)[] = []
  private eventListeners: ((line: string) => void)[] = []
  private endStream: (() => void)[] = []

  async run(cmd: string[], opts?: RunOptions): Promise<RunResult> {
    this.calls.push({ cmd, opts })
    if (cmd[1] === "ps") return { code: 0, stdout: this.psText, stderr: "" }
    if (cmd[1] === "compose") {
      if (this.hold) await new Promise<void>((resolve) => this.held.push(resolve))
      for (const line of this.composeOutput) opts?.onLine?.(line)
      return this.composeResult
    }
    return { code: 0, stdout: "", stderr: "" }
  }

  stream(cmd: string[], onLine: (line: string) => void): StreamHandle {
    this.calls.push({ cmd })
    this.eventListeners.push(onLine)
    let finish!: (code: number) => void
    const done = new Promise<number>((resolve) => (finish = resolve))
    this.endStream.push(() => finish(1))
    return { stop: () => finish(0), done }
  }

  emit(line: string) {
    for (const listener of this.eventListeners) listener(line)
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
}

export function instance(name: string, extra: Partial<Instance> = {}): Instance {
  return { name, dir: `/servers/${name}`, container: `dayz-${name}`, port: "2302", queryPort: "27016", hostNetwork: true, ...extra }
}

export const NO_DETAILS: InstanceDetails = {
  mods: { mods: [], enabled: 0, needsSync: false, updateCount: 0 },
  hostname: null,
}

export type FakeApp = {
  deps: AppDeps
  runner: FakeRunner
  legacy: { action: LegacyAction; instance?: string }[]
  quits: number
}

export function fakeApp(instances: Instance[], details: InstanceDetails = NO_DETAILS): FakeApp {
  const runner = new FakeRunner()
  const fake: FakeApp = {
    runner,
    legacy: [],
    quits: 0,
    deps: undefined as unknown as AppDeps,
  }
  fake.deps = {
    store: createManagerStore({
      docker: new Docker(runner),
      scanInstances: async () => instances,
      eventDebounceMs: 1,
      reconnectMs: 1,
    }),
    loadDetails: async () => details,
    openLegacy: async (action, inst) => {
      fake.legacy.push({ action, instance: inst?.name })
      return 0
    },
    quit: () => {
      fake.quits++
    },
  }
  return fake
}

export const tick = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms))
