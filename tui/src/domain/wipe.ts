// Wiping a server's persistence. Port of wipe_menu in server-manager.sh: the
// same four categories and the same files. No UI code in here.
import { readdir, rm, stat } from "node:fs/promises"
import { join } from "node:path"

export type WipePart = "players" | "vehicles" | "bases" | "loot"

export const WIPE_PARTS: { part: WipePart; label: string; detail: string }[] = [
  { part: "players", label: "Wipe players", detail: "players.db" },
  { part: "vehicles", label: "Wipe vehicles", detail: "vehicles.bin" },
  { part: "bases", label: "Wipe bases", detail: "persistence/data" },
  { part: "loot", label: "Wipe loot", detail: "economy reset" },
]

const MAX_DEPTH = 6 // mpmissions/<mission>/storage_1 sits two levels down; stay well clear of runaway scans

/** First folder named storage_1 below root (find -name storage_1 -type d -print -quit); null when none. */
export async function findStorageDir(root: string, depth = 0): Promise<string | null> {
  if (depth > MAX_DEPTH) return null
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return null
  }
  const folders = entries.filter((e) => e.isDirectory()).map((e) => e.name).sort()
  if (folders.includes("storage_1")) return join(root, "storage_1")
  for (const name of folders) {
    const found = await findStorageDir(join(root, name), depth + 1)
    if (found) return found
  }
  return null
}

export function missionsRoot(instanceDir: string): string {
  return join(instanceDir, "data", "serverfiles", "mpmissions")
}

/** Loot files: types.*, dynamic_*, dynamics.bin*, events.* in storage_1/data. */
const LOOT_FILE = /^(types\..*|dynamic_.*|dynamics\.bin(-journal)?|events\..*)$/

async function removeAll(paths: string[]): Promise<string[]> {
  const removed: string[] = []
  for (const path of paths) {
    try {
      await stat(path)
    } catch {
      continue
    }
    await rm(path, { recursive: true, force: true })
    removed.push(path)
  }
  return removed
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

/** Deletes the chosen parts and returns what was removed. Bases empty all of data/,
 *  so loot is only wiped on its own when bases are not. */
export async function wipe(storage: string, parts: Set<WipePart>): Promise<string[]> {
  const data = join(storage, "data")
  const targets: string[] = []
  if (parts.has("players")) targets.push(join(storage, "players.db"), join(storage, "players.db-journal"))
  if (parts.has("vehicles")) targets.push(join(storage, "vehicles.bin"), join(storage, "vehicles.bin-journal"))
  if (parts.has("bases")) targets.push(...(await names(data)).map((name) => join(data, name)))
  else if (parts.has("loot")) targets.push(...(await names(data)).filter((n) => LOOT_FILE.test(n)).map((n) => join(data, n)))
  return removeAll(targets)
}
