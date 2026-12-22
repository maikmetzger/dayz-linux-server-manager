// BattlEye RCON for one instance through lib/be_rcon.py inside the server
// container. The passwords travel as environment variables
// (docker exec -e NAME), never on a command line.
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { Docker } from "./docker"
import { firstLine } from "./docker"
import type { Instance } from "./instances"
import type { ProcessRunner, RunResult } from "./process"

const RCON_PORT_OFFSET = 3 // BattlEye listens on game port + 3 unless RConPort says otherwise
const DEFAULT_GAME_PORT = 2302
const SCRIPT_IN_CONTAINER = "/tmp/rcon_client.py" // DAYZ_CONTAINER_RCON_SCRIPT
const HOST = "127.0.0.1" // RCON runs inside the server container
const SCRIPT_MISSING = /can't open file|No such file or directory/
const PYTHON_MISSING = /"python3": executable file not found|python3: not found/

export type RconCredentials = { port: number; password: string; adminPassword: string }

export type RconAction = "players" | "kick" | "ban" | "ban_by_guid" | "unban" | "say" | "loadbans"
  | "shutdown" | "lock" | "unlock" | "monitor"

export type RconResult = { success: boolean; response: string; error: string | null }

/** One entry of be_rcon.py's player list (player_from_match). */
export type RconPlayer = { id: number; name: string; ping: number; guid: string; ip: string; status: string }

export type PlayersResult = { count: number; players: RconPlayer[]; error: string | null }

export class RconError extends Error {}

/** What screens use; tests hand in a fake. */
export type RconClient = {
  action(action: RconAction, args?: string[]): Promise<RconResult>
  players(): Promise<PlayersResult>
  command(command: string): Promise<string>
}

/** RConIP 127.x: only the manager reaches RCON (from inside the container), everything
 *  else lets external tools connect. Same rule as is_rcon_external in lib/instance_files.sh. */
export function isRconExternal(rconIp: string | undefined): boolean {
  return !rconIp?.startsWith("127.")
}

/** RConPort and RConPassword of BEServer_x64.cfg. */
export function parseBeConfig(text: string): { port: number | null; password: string } {
  let port: number | null = null
  let password = ""
  for (const raw of text.split("\n")) {
    const [key, value] = raw.replace(/\r$/, "").trim().split(/\s+/)
    if (key === "RConPort" && value && /^\d+$/.test(value) && port === null) port = Number(value)
    if (key === "RConPassword" && value && !password) password = value
  }
  return { port, password }
}

/** passwordAdmin = "..." of serverDZ.cfg; empty when missing. */
export function parseAdminPassword(cfg: string): string {
  return /passwordAdmin\s*=\s*"([^"]*)"/.exec(cfg)?.[1] ?? ""
}

async function readOptional(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8")
  } catch {
    return ""
  }
}

/** Port and passwords of an instance; throws when RCON is not set up. */
export async function readCredentials(inst: Instance): Promise<RconCredentials> {
  const config = join(inst.dir, "data", "config")
  const be = await readOptional(join(config, "BEServer_x64.cfg"))
  if (!be) throw new RconError("BEServer_x64.cfg not found. Set up RCON in RCON settings first.")
  const { port, password } = parseBeConfig(be)
  if (!password) throw new RconError("No RConPassword in BEServer_x64.cfg.")
  const gamePort = Number(inst.port) || DEFAULT_GAME_PORT
  const adminPassword = parseAdminPassword(await readOptional(join(config, "serverDZ.cfg")))
  return { port: port ?? gamePort + RCON_PORT_OFFSET, password, adminPassword }
}

/** Arguments of be_rcon.py after the script path. */
export function rconArgs(port: number, request: { action: RconAction; args?: string[] } | { command: string }, withAdmin: boolean): string[] {
  const args = ["--host", HOST, "--port", String(port)]
  if ("command" in request) args.push("--command", request.command)
  else {
    args.push("--action", request.action, ...(request.args ?? []))
    if (withAdmin) args.push("--admin-password-env", "ADMIN_PASSWORD")
  }
  return [...args, "--password-env", "RCON_PASSWORD"]
}

export class Rcon implements RconClient {
  private copied = false

  constructor(
    private runner: ProcessRunner,
    private docker: Docker,
    private libDir: string,
    private inst: Instance,
    private dockerBin = "docker",
  ) {}

  /** Copies lib/be_rcon.py into the container once per Rcon object. */
  private async ensureScript(): Promise<void> {
    if (this.copied) return
    const res = await this.runner.run([this.dockerBin, "cp", join(this.libDir, "be_rcon.py"), `${this.inst.container}:${SCRIPT_IN_CONTAINER}`])
    if (res.code !== 0) throw new RconError(firstLine(res.stderr) || "Could not copy the RCON client into the container.")
    this.copied = true
  }

  private async exec(request: Parameters<typeof rconArgs>[1]): Promise<RunResult> {
    const creds = await readCredentials(this.inst)
    const run = async () => {
      await this.ensureScript()
      return this.runner.run(
        [this.dockerBin, "exec", "-e", "RCON_PASSWORD", "-e", "ADMIN_PASSWORD", this.inst.container,
          "python3", SCRIPT_IN_CONTAINER, ...rconArgs(creds.port, request, !!creds.adminPassword)],
        { env: { RCON_PASSWORD: creds.password, ADMIN_PASSWORD: creds.adminPassword } },
      )
    }
    let res = await run()
    // a restarted container has an empty /tmp: copy the client again and retry once
    if (res.code !== 0 && SCRIPT_MISSING.test(res.stderr)) {
      this.copied = false
      res = await run()
    }
    if (res.code !== 0 && PYTHON_MISSING.test(res.stderr)) {
      throw new RconError("python3 not found inside the container. Rebuild the server image.")
    }
    return res
  }

  /** A predefined action with JSON output; throws RconError when RCON is not reachable. */
  async action(action: RconAction, args: string[] = []): Promise<RconResult> {
    const res = await this.exec({ action, args })
    const parsed = parseJson<RconResult>(res.stdout)
    if (!parsed) throw new RconError(firstLine(res.stderr) || firstLine(res.stdout) || `RCON failed (exit ${res.code})`)
    return { success: !!parsed.success, response: String(parsed.response ?? ""), error: parsed.error ?? null }
  }

  async players(): Promise<PlayersResult> {
    const res = await this.exec({ action: "players" })
    const parsed = parseJson<PlayersResult>(res.stdout)
    if (!parsed) throw new RconError(firstLine(res.stderr) || firstLine(res.stdout) || `RCON failed (exit ${res.code})`)
    return { count: parsed.count ?? 0, players: parsed.players ?? [], error: parsed.error ?? null }
  }

  /** A raw console command; the server's answer as text. */
  async command(command: string): Promise<string> {
    const res = await this.exec({ command })
    if (res.code !== 0) throw new RconError(firstLine(res.stderr) || firstLine(res.stdout) || `RCON failed (exit ${res.code})`)
    return res.stdout.trimEnd()
  }
}

function parseJson<T>(text: string): T | null {
  const line = text.split("\n").reverse().find((l) => l.trim().startsWith("{"))
  if (!line) return null
  try {
    return JSON.parse(line) as T
  } catch {
    return null
  }
}
