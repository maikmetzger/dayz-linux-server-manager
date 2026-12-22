// New instances, image rebuilds and deletion without UI. The form is checked
// here; the files of a new instance are still written by
// install-dayz-docker.sh in CLI mode (compose file, marker, permissions stay
// in one place). Passwords travel as DAYZ_*_PASS variables, never as
// arguments: arguments show up in ps.
import { rm, stat } from "node:fs/promises"
import { basename, join, relative, resolve } from "node:path"
import { firstLine } from "./docker"
import type { Instance } from "./instances"
import type { ProcessRunner, RunResult } from "./process"

export type InstallForm = {
  name: string
  hostNetwork: boolean
  port: string
  queryPort: string
  steamUser: string
  steamPass: string
  adminPass: string
  rconPass: string
  /** External RCON tools may connect; off: only the manager. */
  rconExternal: boolean
  start: boolean
}

export type InstallField = keyof InstallForm

/** Instance names the installer accepts (parse_args in install-dayz-docker.sh). */
export const NAME_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9-]{0,31}$/
const GAME_PORT_SPAN = 4 // DayZ uses the game port and the three after it
const BASE_PORT = 2302
const BASE_QUERY_PORT = 27016
const PORT_STEP = 100 // next free game port range for one more instance

/** Letters and digits from the system's random source, as random_secret in lib/utils.sh. */
export function randomSecret(length = 20): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789"
  const out: string[] = []
  const bytes = new Uint8Array(length * 2)
  while (out.length < length) {
    crypto.getRandomValues(bytes)
    // 62 * 4 = 248: bytes above it would favor the first letters
    for (const b of bytes) if (b < 248 && out.length < length) out.push(chars[b % 62]!)
  }
  return out.join("")
}

const portOf = (text: string) => (/^\d+$/.test(text) ? Number(text) : NaN)

/** Host networking unless the launcher asks for bridge mode (Windows, macOS: DAYZ_NETWORK_DEFAULT=bridge). */
export function defaultHostNetwork(env: Record<string, string | undefined> = process.env): boolean {
  return env.DAYZ_NETWORK_DEFAULT !== "bridge"
}

/** A form with a free name and free ports next to the existing instances, random passwords. */
export function defaultForm(instances: Instance[], hostNetwork = defaultHostNetwork()): InstallForm {
  const names = new Set(instances.map((i) => i.name.toLowerCase()))
  let n = 1
  while (names.has(`server${n}`)) n++
  let port = BASE_PORT
  while (instances.some((i) => rangesOverlap(port, portOf(i.port)) || inGameRange(portOf(i.queryPort), port))) port += PORT_STEP
  const queries = new Set(instances.map((i) => portOf(i.queryPort)))
  let query = BASE_QUERY_PORT
  while (queries.has(query) || [port, ...instances.map((i) => portOf(i.port))].some((base) => inGameRange(query, base))) query++
  return {
    name: `server${n}`, hostNetwork, port: String(port), queryPort: String(query),
    steamUser: "", steamPass: "", adminPass: randomSecret(), rconPass: randomSecret(), rconExternal: false, start: true,
  }
}

/** port lies in the game port range that starts at base. */
function inGameRange(port: number, base: number): boolean {
  return Number.isFinite(port) && Number.isFinite(base) && port >= base && port < base + GAME_PORT_SPAN
}

function rangesOverlap(a: number, b: number): boolean {
  return Number.isFinite(b) && a < b + GAME_PORT_SPAN && b < a + GAME_PORT_SPAN
}

function checkPort(text: string, span: number): string | undefined {
  const port = portOf(text)
  if (!Number.isInteger(port) || port < 1024 || port + span - 1 > 65535) return `A number from 1024 to ${65536 - span}.`
}

/** Passwords end up in serverDZ.cfg ("...") and BEServer_x64.cfg (one word). */
function checkConfigPassword(text: string): string | undefined {
  if (text.length < 6) return "At least 6 characters."
  if (/[\s"\\]/.test(text)) return "No spaces, quotes or backslashes (the server configs would break)."
}

/** Problem of one field, or undefined when it is fine. */
export function checkField(form: InstallForm, field: InstallField, instances: Instance[]): string | undefined {
  switch (field) {
    case "name":
      if (!NAME_PATTERN.test(form.name)) return "Letters, digits and -, up to 32, not starting with -."
      if (instances.some((i) => i.name.toLowerCase() === form.name.toLowerCase())) return `An instance named ${form.name} exists already.`
      return
    case "port": {
      const problem = checkPort(form.port, GAME_PORT_SPAN)
      if (problem) return problem
      const game = Number(form.port)
      const taken = instances.find((i) => rangesOverlap(game, portOf(i.port)))
      if (taken) return `Ports ${form.port}-${game + 3} overlap with ${taken.name} (${taken.port}-${portOf(taken.port) + 3}).`
      const query = instances.find((i) => inGameRange(portOf(i.queryPort), game))
      if (query) return `Ports ${form.port}-${game + 3} contain the query port of ${query.name} (${query.queryPort}).`
      return
    }
    case "queryPort": {
      const problem = checkPort(form.queryPort, 1)
      if (problem) return problem
      const query = Number(form.queryPort)
      const game = portOf(form.port)
      if (query >= game && query < game + GAME_PORT_SPAN) return `Inside the game ports ${game}-${game + 3}.`
      const taken = instances.find((i) => portOf(i.queryPort) === query)
      if (taken) return `${taken.name} uses this query port.`
      const inside = instances.find((i) => inGameRange(query, portOf(i.port)))
      if (inside) return `Inside the game ports of ${inside.name} (${inside.port}-${portOf(inside.port) + 3}).`
      return
    }
    case "steamUser":
      if (!form.steamUser.trim()) return "DayZ servers need a Steam account that owns DayZ."
      if (form.steamUser.trim().toLowerCase() === "anonymous") return "Anonymous cannot download DayZ."
      return
    case "steamPass":
      return form.steamPass ? undefined : "Needed for steamcmd."
    case "adminPass":
      return checkConfigPassword(form.adminPass)
    case "rconPass":
      return checkConfigPassword(form.rconPass)
  }
}

export const FORM_FIELDS: InstallField[] = ["name", "hostNetwork", "port", "queryPort", "steamUser", "steamPass", "adminPass", "rconPass", "rconExternal", "start"]

/** All problems of the form, by field. */
export function checkForm(form: InstallForm, instances: Instance[]): Partial<Record<InstallField, string>> {
  const problems: Partial<Record<InstallField, string>> = {}
  for (const field of FORM_FIELDS) {
    const problem = checkField(form, field, instances)
    if (problem) problems[field] = problem
  }
  return problems
}

/** install-dayz-docker.sh in CLI mode; the passwords go into env. */
export function installCommand(appDir: string, form: InstallForm): { cmd: string[]; env: Record<string, string> } {
  const cmd = [
    "bash", join(appDir, "install-dayz-docker.sh"),
    "--name", form.name, "--port", form.port, "--query-port", form.queryPort,
    form.hostNetwork ? "--host-net" : "--no-host-net", "--steam-user", form.steamUser.trim(),
  ]
  if (form.rconExternal) cmd.push("--rcon-external")
  if (!form.start) cmd.push("--no-start")
  return { cmd, env: { DAYZ_STEAM_PASS: form.steamPass, DAYZ_ADMIN_PASS: form.adminPass, DAYZ_RCON_PASS: form.rconPass } }
}

/** Rebuilds the server image; --recreate puts a running container on the new image.
 *  The installer looks the instance up by folder (<servers root>/<name>), not by the marker's name. */
export function rebuildCommand(appDir: string, inst: Instance, recreate: boolean): string[] {
  const cmd = ["bash", join(appDir, "install-dayz-docker.sh"), "--rebuild-image", basename(inst.dir)]
  if (recreate) cmd.push("--recreate")
  return cmd
}

/** Switches who can reach RCON (BEServer_x64.cfg and, in bridge mode, the published port). */
export function rconAccessCommand(appDir: string, inst: Instance, external: boolean): string[] {
  return ["bash", join(appDir, "install-dayz-docker.sh"), "--rcon-access", basename(inst.dir), external ? "external" : "internal"]
}

/** Color, cursor and charset codes of the Bash helpers (lib/colors.sh) and of docker. */
const TERMINAL_CODES = /\x1b(\[[0-9;?]*[A-Za-z]|\][^\x07\x1b]*(\x07|\x1b\\)|[()][A-Za-z0-9])|[\x0e\x0f]/g

export function stripTerminalCodes(line: string): string {
  return line.replace(TERMINAL_CODES, "")
}

/** Passes lines on without terminal codes; lines that held only codes are dropped. */
function plain(onLine: (line: string) => void): (line: string) => void {
  return (line) => {
    const text = stripTerminalCodes(line)
    if (text.trim() || !line.includes("\x1b")) onLine(text)
  }
}

export class InstanceAdmin {
  constructor(private runner: ProcessRunner, private appDir: string, private serversRoot: string, private dockerBin = "docker") {}

  install(form: InstallForm, onLine: (line: string) => void): Promise<RunResult> {
    const { cmd, env } = installCommand(this.appDir, form)
    return this.runner.run(cmd, { env, onLine: plain(onLine) })
  }

  rebuild(inst: Instance, recreate: boolean, onLine: (line: string) => void): Promise<RunResult> {
    return this.runner.run(rebuildCommand(this.appDir, inst, recreate), { onLine: plain(onLine) })
  }

  /** Applies after the next restart of the server. Throws with the script's message when it fails. */
  async setRconAccess(inst: Instance, external: boolean): Promise<void> {
    const res = await this.runner.run(rconAccessCommand(this.appDir, inst, external))
    if (res.code !== 0) throw new Error(stripTerminalCodes(firstLine(res.stderr)) || `The installer ended with code ${res.code}.`)
  }

  /** Stops and removes the container, then the instance folder with all its data. Refuses folders outside the servers root or without the marker. */
  async delete(inst: Instance, onLine: (line: string) => void): Promise<void> {
    const dir = resolve(inst.dir)
    const inside = relative(resolve(this.serversRoot), dir)
    if (!inside || inside.startsWith("..") || inside.includes("/")) throw new Error(`${dir} is not an instance folder of ${this.serversRoot}.`)
    if (!(await stat(join(dir, ".dayz-instance")).catch(() => null))) throw new Error(`No instance marker in ${dir}.`)
    if (await stat(join(dir, "docker-compose.yml")).catch(() => null)) {
      onLine("$ docker compose down --remove-orphans")
      await this.runner.run([this.dockerBin, "compose", "down", "--remove-orphans"], { cwd: dir, onLine })
    }
    onLine(`$ docker rm -f ${inst.container}`)
    // a container that is already gone is fine
    await this.runner.run([this.dockerBin, "rm", "-f", inst.container], { onLine })
    onLine(`$ rm -rf ${dir}`)
    await rm(dir, { recursive: true, force: true })
  }
}
