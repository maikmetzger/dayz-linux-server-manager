// Wiping a server's persistence. Port of wipe_menu in server-manager.sh: the
// same four categories and the same files. No UI code in here.
import { readdir, rm, stat } from "node:fs/promises"
import { join } from "node:path"
import { missionPath } from "./modfiles"

export type WipePart = "players" | "vehicles" | "bases" | "loot"

export const WIPE_PARTS: { part: WipePart; label: string; detail: string }[] = [
  { part: "players", label: "Wipe players", detail: "players.db" },
  { part: "vehicles", label: "Wipe vehicles", detail: "vehicles.bin" },
  { part: "bases", label: "Wipe bases", detail: "persistence/data" },
  { part: "loot", label: "Wipe loot", detail: "economy reset" },
]

/** storage_1 of the active mission (template in serverDZ.cfg; run.sh passes -instanceId=1).
 *  The first storage_1 anywhere could belong to a map the server ran before. */
export async function findStorageDir(instanceDir: string): Promise<{ mission: string | null; storage: string | null }> {
  const mission = await missionPath(instanceDir)
  if (!mission) return { mission: null, storage: null }
  const storage = join(mission, "storage_1")
  try {
    if ((await stat(storage)).isDirectory()) return { mission, storage }
  } catch {
    // not saved yet
  }
  return { mission, storage: null }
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
