// Docker access for the manager: container states, compose actions and the
// event stream that keeps the status live. No UI code in here.
import type { ProcessRunner, RunResult, StreamHandle } from "./process"
import { parseStatsLine, STATS_FORMAT, type StatsSample } from "./stats"

export type ContainerState =
  | "running" | "restarting" | "paused" | "exited" | "created" | "dead" | "removing" | "missing"

export type Health = "healthy" | "unhealthy" | "starting" | ""

export type ContainerStatus = {
  state: ContainerState
  health: Health
  /** Docker's own text, e.g. "Up 5 minutes (healthy)". */
  text: string
}

/** What the UI shows. "STARTING" covers a running container whose health check has not passed yet. */
export type StatusLabel = "RUNNING" | "STARTING" | "UNHEALTHY" | "RESTARTING" | "PAUSED" | "STOPPED" | "NOT CREATED"

export type ComposeAction = "start" | "stop" | "restart"

// Same rule as list_dayz_containers in lib/docker.sh
const DAYZ_CONTAINER = /^dayz-[A-Za-z0-9][A-Za-z0-9-]{0,31}$/
const PS_FORMAT = "{{.Names}}\t{{.State}}\t{{.Status}}"
const KNOWN_STATES: ContainerState[] = ["running", "restarting", "paused", "exited", "created", "dead", "removing"]

export const MISSING: ContainerStatus = { state: "missing", health: "", text: "" }

export function isDayzContainer(name: string): boolean {
  return DAYZ_CONTAINER.test(name)
}

export function containerName(instanceName: string): string {
  return `dayz-${instanceName}`
}

export function healthFromText(text: string): Health {
  const match = /\((healthy|unhealthy|health: starting)\)/.exec(text)
  if (!match) return ""
  return match[1] === "health: starting" ? "starting" : (match[1] as Health)
}

/** Parses `docker ps -a --format PS_FORMAT` output, keeping DayZ containers only. */
export function parsePs(text: string): Map<string, ContainerStatus> {
  const result = new Map<string, ContainerStatus>()
  for (const line of text.split("\n")) {
    const [name, rawState, statusText = ""] = line.split("\t")
    if (!name || !isDayzContainer(name)) continue
    const state = KNOWN_STATES.includes(rawState as ContainerState) ? (rawState as ContainerState) : "dead"
    result.set(name, { state, health: healthFromText(statusText), text: statusText })
  }
  return result
}

export function statusLabel(status: ContainerStatus): StatusLabel {
  switch (status.state) {
    case "running":
      if (status.health === "starting") return "STARTING"
      if (status.health === "unhealthy") return "UNHEALTHY"
      return "RUNNING"
    case "restarting": return "RESTARTING"
    case "paused": return "PAUSED"
    case "missing": return "NOT CREATED"
    default: return "STOPPED"
  }
}

export function isRunning(status: ContainerStatus): boolean {
  return status.state === "running" || status.state === "restarting"
}

/** The compose commands behind each action, run one after another (same as the Bash menu). */
export function composeSteps(action: ComposeAction): string[][] {
  switch (action) {
    case "start": return [["up", "-d"]]
    case "stop": return [["stop"]]
    case "restart": return [["stop"], ["up", "-d"]]
  }
}

export class Docker {
  constructor(private runner: ProcessRunner, private bin = "docker") {}

  async listDayz(): Promise<Map<string, ContainerStatus>> {
    const res = await this.runner.run([this.bin, "ps", "-a", "--format", PS_FORMAT])
    if (res.code !== 0) throw new Error(firstLine(res.stderr) || "docker ps failed")
    return parsePs(res.stdout)
  }

  /** Runs a compose action in the instance folder, streaming its output. Stops at the first failing step. */
  async compose(dir: string, action: ComposeAction, onLine: (line: string) => void): Promise<RunResult> {
    let last: RunResult = { code: 0, stdout: "", stderr: "" }
    for (const args of composeSteps(action)) {
      onLine(`$ docker compose ${args.join(" ")}`)
      last = await this.runner.run([this.bin, "compose", ...args], { cwd: dir, onLine })
      if (last.code !== 0) break
    }
    return last
  }

  /** Runs a command inside a running container, streaming its output. */
  async exec(container: string, cmd: string[], onLine: (line: string) => void): Promise<RunResult> {
    onLine(`$ ${cmd.join(" ")}`)
    return this.runner.run([this.bin, "exec", container, ...cmd], { onLine })
  }

  /** Follows `docker stats` of one container, one sample about every second. */
  watchStats(container: string, onSample: (sample: StatsSample) => void): StreamHandle {
    return this.runner.stream([this.bin, "stats", "--format", STATS_FORMAT, container], (line) => {
      const sample = parseStatsLine(line)
      if (sample) onSample(sample)
    })
  }

  /** Updates the game files inside the running server (same as _update_server). */
  updateServer(container: string, onLine: (line: string) => void): Promise<RunResult> {
    return this.exec(container, ["/dayz/run.sh", "update-server"], onLine)
  }

  /** Interactive shell command for the terminal hand-off. */
  shellCommand(container: string): string[] {
    return [this.bin, "exec", "-it", container, "/bin/bash"]
  }

  /** Calls onChange with the container name for every container event of a DayZ container. */
  watchEvents(onChange: (name: string) => void): StreamHandle {
    const cmd = [this.bin, "events", "--filter", "type=container", "--format", "{{.Actor.Attributes.name}}"]
    return this.runner.stream(cmd, (line) => {
      const name = line.trim()
      if (isDayzContainer(name)) onChange(name)
    })
  }
}

export function firstLine(text: string): string {
  return text.split("\n").find((l) => l.trim())?.trim() ?? ""
}
