// Admin IDs of the admin tool mods and the server passwords. Port of
// lib/admin_config.sh: same tools, files and formats. Writes go through a
// temporary file and a rename, so a crash never leaves half a file.
import { chown, mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import type { Instance } from "./instances"
import type { PythonBridge } from "./python"
import { parseAdminPassword, parseBeConfig } from "./rcon"

export type ToolFormat = "text_list" | "json_dir" | "json_array"

export type AdminTool = { modId: string; name: string; path: string; format: ToolFormat }

/** ADMIN_TOOL_PATTERNS: workshop ID, name, path below the profile folder, format. */
export const ADMIN_TOOLS: AdminTool[] = [
  { modId: "1828439124", name: "VPPAdminTools", path: "VPPAdminTools/Permissions/SuperAdmins/SuperAdmins.txt", format: "text_list" },
  { modId: "1564026768", name: "Community Online Tools", path: "PermissionsFramework/Players", format: "json_dir" },
  { modId: "1582756848", name: "ZomBerry", path: "Zomberry/admins.cfg", format: "text_list" },
  { modId: "2116151222", name: "DayZ Expansion", path: "ExpansionMod/Settings/PermissionsSettings.json", format: "json_array" },
]

const VPP_CREDENTIALS = "VPPAdminTools/Permissions/credentials.txt"
const STEAM_TIMEOUT_MS = 3000 // get_steam_username: curl --max-time 3
const SHORT_ID = 6 // fallback name: the last digits of the ID

/** 17 digits starting with 7656119 (validate_steam64). */
export function isSteam64(id: string): boolean {
  return /^7656119\d{10}$/.test(id)
}

const profileDir = (inst: Instance) => join(inst.dir, "data", "profile")
const configDir = (inst: Instance) => join(inst.dir, "data", "config")

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, "utf8")
  } catch {
    return null
  }
}

/** Replaces a file through a temporary file; keeps mode and owner of an existing file. */
export async function writeAtomic(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const old = await stat(path).catch(() => null)
  const temp = `${path}.tmp-${process.pid}`
  await writeFile(temp, text, old ? { mode: old.mode & 0o777 } : undefined)
  // the manager runs as the server's user; only another owner (root) would need this
  if (old) await chown(temp, old.uid, old.gid).catch(() => undefined)
  await rename(temp, path)
}

/** A mod counts when its ID is an enabled line of mods.txt or servermods.txt. */
export async function installedTools(inst: Instance): Promise<AdminTool[]> {
  const lines = new Set<string>()
  for (const file of ["mods.txt", "servermods.txt"]) {
    for (const line of ((await readText(join(configDir(inst), file))) ?? "").split("\n")) lines.add(line.trim())
  }
  return ADMIN_TOOLS.filter((tool) => lines.has(tool.modId))
}

const idLines = (text: string | null) => (text ?? "").split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l))

export async function toolAdmins(inst: Instance, tool: AdminTool): Promise<string[]> {
  const path = join(profileDir(inst), tool.path)
  if (tool.format === "text_list") return idLines(await readText(path))
  if (tool.format === "json_array") {
    try {
      const admins = (JSON.parse((await readText(path)) ?? "{}") as { Admins?: unknown[] }).Admins ?? []
      return admins.map(String)
    } catch {
      return []
    }
  }
  // COT: one JSON file per player; admins have the Admin role
  const names = await readdir(path).catch(() => [] as string[])
  const admins: string[] = []
  for (const name of names.filter((n) => n.endsWith(".json")).sort()) {
    const text = (await readText(join(path, name))) ?? ""
    if (/"(RoleName|Roles)".*[:[].*"Admin"/i.test(text)) admins.push(name.slice(0, -".json".length))
  }
  return admins
}

const cotRecord = (id: string, role: string) => `{\n    "Steam64ID": "${id}",\n    "RoleName": "${role}"\n}\n`

export async function addToolAdmin(inst: Instance, tool: AdminTool, id: string): Promise<void> {
  if (!isSteam64(id)) throw new Error("Invalid Steam64 ID format. Must be 17 digits starting with 7656119")
  const path = join(profileDir(inst), tool.path)
  if (tool.format === "json_dir") return writeAtomic(join(path, `${id}.json`), cotRecord(id, "Admin"))
  if (tool.format === "text_list") {
    const text = (await readText(path)) ?? ""
    if (idLines(text).includes(id)) return
    return writeAtomic(path, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${id}\n`)
  }
  let data: { Admins?: unknown[]; [key: string]: unknown } = { EnablePermissions: 1, Admins: [] }
  try {
    data = JSON.parse((await readText(path)) ?? "") as typeof data
  } catch { /* a missing or broken file starts fresh, as in add_expansion_admin */ }
  const admins = (data.Admins ?? []).map(String)
  if (!admins.includes(id)) data.Admins = [...admins, id]
  return writeAtomic(path, JSON.stringify(data, null, 2))
}

export async function removeToolAdmin(inst: Instance, tool: AdminTool, id: string): Promise<void> {
  const path = join(profileDir(inst), tool.path)
  if (tool.format === "json_dir") {
    const file = join(path, `${id}.json`)
    // reset to Everyone instead of deleting, like remove_cot_admin
    if ((await readText(file)) !== null) await writeAtomic(file, cotRecord(id, "Everyone"))
    return
  }
  const text = await readText(path)
  if (text === null) return
  if (tool.format === "text_list") {
    return writeAtomic(path, text.split("\n").filter((line) => line.trim() !== id).join("\n"))
  }
  const data = JSON.parse(text) as { Admins?: unknown[] }
  data.Admins = (data.Admins ?? []).filter((admin) => String(admin) !== id)
  return writeAtomic(path, JSON.stringify(data, null, 2))
}

export async function vppPassword(inst: Instance): Promise<string> {
  return ((await readText(join(profileDir(inst), VPP_CREDENTIALS))) ?? "").split("\n")[0]?.trim() ?? ""
}

export async function setVppPassword(inst: Instance, password: string): Promise<void> {
  await writeAtomic(join(profileDir(inst), VPP_CREDENTIALS), `${password}\n`)
}

export async function dayzAdminPassword(inst: Instance): Promise<string> {
  return parseAdminPassword((await readText(join(configDir(inst), "serverDZ.cfg"))) ?? "")
}

export async function rconPassword(inst: Instance): Promise<string> {
  return parseBeConfig((await readText(join(configDir(inst), "BEServer_x64.cfg"))) ?? "").password
}

/** passwordAdmin through config_parser.py (it writes the value verbatim); appended when missing. */
export async function setDayzAdminPassword(python: PythonBridge, inst: Instance, password: string): Promise<void> {
  if (password.includes('"')) throw new Error('The password must not contain a double quote (")')
  const file = join(configDir(inst), "serverDZ.cfg")
  const text = await readText(file)
  if (text === null) throw new Error("serverDZ.cfg not found")
  if (!/^passwordAdmin\s*=/m.test(text)) {
    return writeAtomic(file, `${text}${text.endsWith("\n") || !text ? "" : "\n"}passwordAdmin = "${password}";\n`)
  }
  await configSet(python, "cfg", file, "passwordAdmin", password)
}

/** RConPassword of BEServer_x64.cfg; the file is created when missing (set_rcon_password). */
export async function setRconPassword(python: PythonBridge, inst: Instance, password: string): Promise<void> {
  if (/\s/.test(password)) throw new Error("The RCON password must not contain spaces")
  const file = join(configDir(inst), "BEServer_x64.cfg")
  if ((await readText(file)) === null) return writeAtomic(file, `RConPassword ${password}\n`)
  await configSet(python, "beserver", file, "RConPassword", password)
}

async function configSet(python: PythonBridge, format: string, file: string, key: string, value: string): Promise<void> {
  const res = await python.run("config_parser.py", ["set", format, file, key, value])
  if (res.code !== 0) throw new Error(`config_parser.py could not write ${key}`)
}

export type FetchText = (url: string, signal: AbortSignal) => Promise<string>

const defaultFetch: FetchText = async (url, signal) => (await fetch(url, { signal })).text()

/** Display names from the public Steam profile XML; the last digits when the lookup fails. */
export function createSteamNames(fetchText: FetchText = defaultFetch) {
  const cache = new Map<string, string>()
  return async (id: string): Promise<string> => {
    const known = cache.get(id)
    if (known) return known
    let name = ""
    try {
      const xml = await fetchText(`https://steamcommunity.com/profiles/${id}/?xml=1`, AbortSignal.timeout(STEAM_TIMEOUT_MS))
      name = /<steamID><!\[CDATA\[([^\]]+)/.exec(xml)?.[1] ?? ""
    } catch { /* offline or blocked: fall back to the short ID */ }
    const result = name || id.slice(-SHORT_ID)
    cache.set(id, result)
    return result
  }
}

