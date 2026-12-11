// Read side of the mod lists (mods.txt, servermods.txt) with the same rules
// as get_all_mod_ids and get_mod_type in lib/mods.sh.
import { join } from "node:path"

export type ModType = "both" | "client" | "server" | "disabled"

export type ModEntry = { id: string; name: string; type: ModType }

export type ModSummary = {
  mods: ModEntry[]
  enabled: number
  /** data/config/.needs_sync exists: the list changed since the last sync. */
  needsSync: boolean
  /** Mods with a newer workshop version, from data/state/update_cache.json. */
  updateCount: number
}

/** All IDs a file mentions, commented out ones included, in file order. */
export function listedIds(text: string): string[] {
  const ids: string[] = []
  for (const line of text.split("\n")) {
    // first token after an optional "#", digits only ("123abc" is not a mod line)
    const token = line.replace(/^\s*#?\s*/, "").split(/\s+/)[0]
    if (/^\d+$/.test(token)) ids.push(token)
  }
  return ids
}

/** IDs on a line of their own, not commented out. */
export function activeIds(text: string): Set<string> {
  return new Set(text.split("\n").map((l) => l.trim()).filter((l) => /^\d+$/.test(l)))
}

/** `id|name` lines of the shared name cache (save_mod_cache in lib/mods.sh). */
export function parseNameCache(text: string): Map<string, string> {
  const names = new Map<string, string>()
  for (const line of text.split("\n")) {
    const bar = line.indexOf("|")
    if (bar > 0) names.set(line.slice(0, bar), line.slice(bar + 1))
  }
  return names
}

export function modType(id: string, client: Set<string>, server: Set<string>): ModType {
  if (client.has(id) && server.has(id)) return "both"
  if (client.has(id)) return "client"
  if (server.has(id)) return "server"
  return "disabled"
}

export function buildModList(modsText: string, serverModsText: string, names: Map<string, string>): ModEntry[] {
  const ids = [...new Set([...listedIds(modsText), ...listedIds(serverModsText)])]
  const client = activeIds(modsText)
  const server = activeIds(serverModsText)
  return ids.map((id) => ({ id, name: names.get(id) ?? `Workshop ${id}`, type: modType(id, client, server) }))
}

export function parseUpdateCount(json: string): number {
  try {
    const count = Number(JSON.parse(json)?.update_count ?? 0)
    return Number.isFinite(count) && count > 0 ? count : 0
  } catch {
    return 0
  }
}

async function readOr(path: string, fallback = ""): Promise<string> {
  try {
    const file = Bun.file(path)
    return (await file.exists()) ? await file.text() : fallback
  } catch {
    return fallback
  }
}

export async function readModSummary(instanceDir: string, nameCacheFile: string): Promise<ModSummary> {
  const config = join(instanceDir, "data", "config")
  const [modsText, serverText, cacheText, updateJson, needsSync] = await Promise.all([
    readOr(join(config, "mods.txt")),
    readOr(join(config, "servermods.txt")),
    readOr(nameCacheFile),
    readOr(join(instanceDir, "data", "state", "update_cache.json"), "{}"),
    Bun.file(join(config, ".needs_sync")).exists(),
  ])
  const mods = buildModList(modsText, serverText, parseNameCache(cacheText))
  return {
    mods,
    enabled: mods.filter((m) => m.type !== "disabled").length,
    needsSync,
    updateCount: parseUpdateCount(updateJson),
  }
}
