// Files of one instance that the Mod Manager reads and writes.
import { chmod, mkdir, readdir, rename, rm, stat, unlink, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import type { ModFilesText } from "./modlist"

const WORKSHOP_SUBPATH = join("steamapps", "workshop", "content", "221100")
const MISSION_SEARCH_DEPTH = 6 // same limit as the find fallback in get_mission_path

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  } catch {
    return false
  }
}

async function readOr(path: string, fallback = ""): Promise<string> {
  const file = Bun.file(path)
  return (await file.exists()) ? file.text() : fallback
}

/** Writes through a temp file and rename, keeping the old file mode. */
export async function writeAtomic(path: string, text: string): Promise<void> {
  const mode = await stat(path).then((s) => s.mode & 0o777, () => 0o644)
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}`)
  await writeFile(tmp, text)
  await chmod(tmp, mode)
  await rename(tmp, path)
}

export class InstanceModFiles {
  readonly config: string
  constructor(readonly dir: string) {
    this.config = join(dir, "data", "config")
  }

  get modsFile() { return join(this.config, "mods.txt") }
  get serverModsFile() { return join(this.config, "servermods.txt") }
  get needsSyncFile() { return join(this.config, ".needs_sync") }
  get pendingFile() { return join(this.config, ".pending_sync_mods") }
  get updateCacheFile() { return join(this.dir, "data", "state", "update_cache.json") }
  get serverKeysDir() { return join(this.dir, "data", "serverfiles", "keys") }

  /** Both places the workshop folder can be (mod_status.py gets both). */
  workshopDirs(): string[] {
    return [join(this.dir, "serverfiles", WORKSHOP_SUBPATH), join(this.dir, "data", "serverfiles", WORKSHOP_SUBPATH)]
  }

  /** The workshop folder sync and update checks use (data/ first, like _mod_manager_sync). */
  async workshopDir(): Promise<string> {
    const [legacy, current] = this.workshopDirs()
    return (await exists(current)) ? current : legacy
  }

  async read(): Promise<ModFilesText> {
    const [mods, server] = await Promise.all([readOr(this.modsFile), readOr(this.serverModsFile)])
    return { mods, server }
  }

  async write(before: ModFilesText, after: ModFilesText): Promise<void> {
    await mkdir(this.config, { recursive: true })
    if (after.mods !== before.mods) await writeAtomic(this.modsFile, after.mods)
    if (after.server !== before.server) await writeAtomic(this.serverModsFile, after.server)
  }

  async isDirty(): Promise<boolean> {
    return exists(this.needsSyncFile)
  }

  /** IDs changed since the last sync (shown yellow until synced). */
  async pendingIds(): Promise<Set<string>> {
    return new Set((await readOr(this.pendingFile)).split(/\s+/).filter(Boolean))
  }

  /** The list changed: [SYNC NEEDED] until the next sync; `id` is remembered as pending. */
  async markDirty(id?: string): Promise<void> {
    await writeFile(this.needsSyncFile, "")
    if (id) {
      const text = await readOr(this.pendingFile)
      await writeFile(this.pendingFile, (text && !text.endsWith("\n") ? text + "\n" : text) + id + "\n")
    }
  }

  async clearDirty(): Promise<void> {
    await rm(this.needsSyncFile, { force: true })
    await rm(this.pendingFile, { force: true })
  }

  /** Deletes the server keys a mod brought along (uninstall_mod); returns how many. */
  async removeModKeys(id: string): Promise<number> {
    let keys: string[]
    try {
      keys = (await readdir(join(await this.workshopDir(), id, "keys"))).filter((k) => k.endsWith(".bikey"))
    } catch {
      return 0 // mod folder gone: nothing to clean up
    }
    let count = 0
    for (const key of keys) {
      const target = join(this.serverKeysDir, key)
      if (await exists(target)) {
        await unlink(target)
        count++
      }
    }
    return count
  }

  /** {id: installed version} for workshop_search.py --check-updates (get_mod_local_version). */
  async localVersions(ids: string[]): Promise<Record<string, number>> {
    const workshop = await this.workshopDir()
    const versions: Record<string, number> = {}
    for (const id of ids) {
      const version = Number((await readOr(join(workshop, id, ".installed_version"))).trim())
      if (Number.isFinite(version) && version > 0) versions[id] = version
      else versions[id] = await stat(join(workshop, id)).then((s) => Math.floor(s.mtimeMs / 1000), () => 0)
    }
    return versions
  }
}

/** template = "..." from serverDZ.cfg, any spelling DayZ accepts (get_mission_path). */
export function missionTemplate(cfg: string): string | null {
  return /template\s*=\s*"([^"]+)"/i.exec(cfg)?.[1] ?? null
}

async function findEconomyDir(dir: string, depth: number): Promise<string | null> {
  if (depth > MISSION_SEARCH_DEPTH) return null
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return null
  }
  if (entries.some((e) => e.isFile() && (e.name === "cfgeconomycore.xml" || e.name === "economy.xml"))) return dir
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const found = await findEconomyDir(join(dir, entry.name), depth + 1)
    if (found) return found
  }
  return null
}

/** Mission folder of an instance, null when there is none (get_mission_path in lib/utils.sh). */
export async function missionPath(instanceDir: string): Promise<string | null> {
  const cfgCandidates = ["data/config/serverDZ.cfg", "data/serverfiles/serverDZ.cfg", "serverfiles/serverDZ.cfg", "serverDZ.cfg"]
  for (const rel of cfgCandidates) {
    const cfg = join(instanceDir, rel)
    if (!(await exists(cfg))) continue
    const template = missionTemplate(await Bun.file(cfg).text())
    if (template) {
      for (const base of ["data/serverfiles/mpmissions", "data/mpmissions", "serverfiles/mpmissions", "mpmissions"]) {
        const path = join(instanceDir, base, template)
        if (await exists(path)) return path
      }
    }
    break
  }
  return findEconomyDir(instanceDir, 1)
}
