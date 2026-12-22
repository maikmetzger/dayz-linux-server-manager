// Everything the Mod Manager screen does with files, Python modules, Steam
// and Docker, without any UI. One instance per opened instance.
import { mkdir } from "node:fs/promises"
import { dirname, join } from "node:path"
import { dependencyWarning, parseRulesDependencies, reverseDependency } from "./deps"
import type { Docker } from "./docker"
import { InstanceModFiles, missionPath, writeAtomic } from "./modfiles"
import { deleteMod, isListed, addId, moveMod, toggleType, type ModFilesText } from "./modlist"
import { buildModList, parseNameCache, type ModType } from "./mods"
import type { RunResult } from "./process"
import type { PythonBridge } from "./python"
import { fetchModNames, mergeNameCache, type FetchLike } from "./steam"

export type ModRow = {
  id: string
  name: string
  type: ModType
  /** Dependency or load order problem, empty when fine. */
  warning: string
  wsDate: string
  syncDate: string
  hasUpdate: boolean
  /** mod_status.py letters: U update, M folder missing, D link not deployed. */
  reason: string
  /** Changed since the last sync. */
  pending: boolean
}

export type ModListState = { rows: ModRow[]; dirty: boolean }

export type CeFile = { mod_id: string; mod_name: string; filename: string; ce_type: string; status: string; ignored: boolean }

export type ModServiceDeps = {
  dir: string
  container: string
  python: PythonBridge
  docker: Docker
  nameCacheFile: string
  rulesFile: string
  fetch?: FetchLike
}

const EMPTY_UPDATE_CACHE = '{"mods": {}, "update_count": 0, "checked_at": 0}'
const UNKNOWN_NAME = /^Workshop \d+$/

/** One mod_status.py line: WS_DATE|SYNC_DATE|INSTALL_DATE|HAS_UPDATE|REASON */
export function parseStatusLine(line: string) {
  const [wsDate, syncDate, , hasUpdate, reason] = line.split("|")
  return { wsDate: wsDate || "-", syncDate: syncDate || "-", hasUpdate: hasUpdate === "1", reason: reason ?? "" }
}

/** Synced column text, as _mod_manager_row_values shows it. */
export function syncText(row: Pick<ModRow, "syncDate" | "reason">): string {
  if (row.reason.includes("M")) return "MISSING FILE"
  if (row.reason.includes("D")) return "MISSING LINK"
  return row.syncDate
}

/** Both lists are synced even when the first fails; the exit code covers both (as server-manager.sh). */
export const MOD_SYNC_COMMAND =
  '/dayz/run.sh sync-mods; a=$?; /dayz/run.sh sync-servermods; b=$?; [ "$a" -eq 0 ] && [ "$b" -eq 0 ]'

export class ModService {
  readonly files: InstanceModFiles

  constructor(private deps: ModServiceDeps) {
    this.files = new InstanceModFiles(deps.dir)
  }

  async load(): Promise<ModListState> {
    const [text, cache, rulesText, pending, dirty] = await Promise.all([
      this.files.read(), this.readText(this.deps.nameCacheFile), this.readText(this.deps.rulesFile, "{}"),
      this.files.pendingIds(), this.files.isDirty(),
    ])
    const mods = buildModList(text.mods, text.server, parseNameCache(cache))
    const enabled = mods.filter((m) => m.type !== "disabled").map((m) => m.id)
    const rules = parseRulesDependencies(rulesText)
    const statuses = await this.statusLines(mods.map((m) => m.id))
    const rows = mods.map((mod, i) => ({
      ...mod,
      warning: mod.type === "disabled" ? "" : dependencyWarning(mod.id, enabled, rules),
      ...parseStatusLine(statuses[i] ?? ""),
      pending: pending.has(mod.id),
    }))
    return { rows, dirty }
  }

  /** Looks up unknown names at Steam; true when the cache got new names. */
  async refreshNames(rows: ModRow[]): Promise<boolean> {
    const unknown = rows.filter((r) => UNKNOWN_NAME.test(r.name)).map((r) => r.id)
    const names = await fetchModNames(unknown, this.deps.fetch)
    if (names.size === 0) return false
    await mkdir(dirname(this.deps.nameCacheFile), { recursive: true })
    await writeAtomic(this.deps.nameCacheFile, mergeNameCache(await this.readText(this.deps.nameCacheFile), names))
    return true
  }

  async toggle(row: ModRow): Promise<void> {
    await this.change((text) => toggleType(text, row.id, row.type), row.id)
  }

  async move(row: ModRow, direction: "up" | "down"): Promise<void> {
    await this.change((text) => moveMod(text, row.id, direction))
  }

  /** Adds a mod as client mod; false when it is already listed. */
  async add(id: string): Promise<boolean> {
    const text = await this.files.read()
    if (isListed(text, id)) return false
    await this.change((t) => ({ mods: addId(t.mods, id), server: t.server }))
    return true
  }

  /** Adds several mods as client mods (Workshop browser): `top` ids go to the start of the
   *  load order (frameworks), the rest is appended; listed ones are skipped. Returns the added ids. */
  async addMany(ids: string[], top: string[] = []): Promise<string[]> {
    const text = await this.files.read()
    const fresh = [...new Set(ids)].filter((id) => !isListed(text, id))
    if (fresh.length === 0) return []
    const first = fresh.filter((id) => top.includes(id))
    const rest = fresh.filter((id) => !top.includes(id))
    await this.change((t) => {
      const mods = first.length ? `${first.join("\n")}\n${t.mods}` : t.mods
      return { mods: rest.reduce(addId, mods), server: t.server }
    })
    return fresh
  }

  /** Enabled mod that needs `id`, so it must not be removed. */
  blockerOf(id: string, rows: ModRow[]): ModRow | undefined {
    const enabled = rows.filter((r) => r.type !== "disabled").map((r) => r.id)
    const blocker = reverseDependency(id, enabled)
    return rows.find((r) => r.id === blocker)
  }

  /** Removes the mod from both lists and deletes its server keys; returns the key count. */
  async remove(id: string): Promise<number> {
    await this.change((text) => deleteMod(text, id))
    return this.files.removeModKeys(id)
  }

  /** CE files of the enabled mods; onlyNew: neither linked, merged nor ignored. */
  async ceFiles(onlyNew: boolean): Promise<CeFile[]> {
    const mission = await missionPath(this.deps.dir)
    if (!mission) return []
    const args = [
      "scan", "--format", "json", "--workshop-dir", await this.files.workshopDir(), "--mission-path", mission,
      "--instance-dir", this.deps.dir, "--mods-file", this.files.modsFile, "--mods-file", this.files.serverModsFile,
      "--ignore-file", join(mission, "CustomCE", ".ce_ignored.json"),
    ]
    try {
      return await this.deps.python.json<CeFile[]>("ce_scanner.py", onlyNew ? [...args, "--only-new"] : args)
    } catch {
      return []
    }
  }

  /** Copies the mods into the server (run.sh sync-mods and sync-servermods). [SYNC NEEDED]
   *  is cleared only when both succeed: a failed login must not look like a done sync. */
  async sync(onLine: (line: string) => void): Promise<RunResult> {
    const res = await this.deps.docker.exec(this.deps.container, ["bash", "-c", MOD_SYNC_COMMAND], onLine)
    if (res.code === 0) await this.files.clearDirty()
    return res
  }

  async fixMods(onLine: (line: string) => void): Promise<RunResult> {
    return this.deps.docker.exec(this.deps.container,
      ["bash", "-c", "/dayz/run.sh fix-mods && /dayz/run.sh fix-servermods"], onLine)
  }

  /** Asks Steam for newer workshop versions and stores the answer (check_all_mod_updates). */
  async checkUpdates(rows: ModRow[]): Promise<number | null> {
    if (rows.length === 0) return 0
    const versions = await this.files.localVersions(rows.map((r) => r.id))
    try {
      const result = await this.deps.python.json<{ update_count?: number }>(
        "workshop_search.py", ["--check-updates", JSON.stringify(versions)])
      await mkdir(dirname(this.files.updateCacheFile), { recursive: true })
      await writeAtomic(this.files.updateCacheFile, JSON.stringify(result))
      return result.update_count ?? 0
    } catch {
      return null // Steam unreachable: the old cache stays
    }
  }

  private async change(edit: (text: ModFilesText) => ModFilesText, pendingId?: string) {
    const before = await this.files.read()
    await this.files.write(before, edit(before))
    await this.files.markDirty(pendingId)
  }

  private async statusLines(ids: string[]): Promise<string[]> {
    if (ids.length === 0) return []
    const args = this.files.workshopDirs().flatMap((d) => ["--workshop-dir", d])
    const cache = await this.readText(this.files.updateCacheFile, EMPTY_UPDATE_CACHE)
    const res = await this.deps.python.run("mod_status.py", [...args, ...ids], cache)
    return res.code === 0 ? res.stdout.split("\n").filter(Boolean) : []
  }

  private async readText(path: string, fallback = ""): Promise<string> {
    const file = Bun.file(path)
    try {
      return (await file.exists()) ? await file.text() : fallback
    } catch {
      return fallback
    }
  }
}
