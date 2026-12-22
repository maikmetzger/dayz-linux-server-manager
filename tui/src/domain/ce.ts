// Central Economy files of mods: link them into the mission (CustomCE plus a
// cfgeconomycore.xml entry) or merge them (random presets, event groups), and
// undo both. Port of ce_activate_file, register_modular_loot,
// unregister_modular_loot, merge_ce_file_python and unmerge_ce_file_python
// (lib/mod_config.sh); the XML work stays in lib/xml_parser.py and
// lib/merge_tracking.py.
import { appendFile, copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { firstLine } from "./docker"
import { missionPath, writeAtomic } from "./modfiles"
import { PythonError, type PythonBridge } from "./python"

/** One CE file of an enabled mod as lib/ce_scanner.py scan --format json prints it. */
export type CeFile = {
  mod_id: string
  mod_name: string
  file_path: string
  filename: string
  ce_type: string
  status: string
  linked_filename: string
  modified: boolean
  ignored: boolean
}

/** Folders of CustomCE, one per linked CE type (setup_modular_loot). */
export const CE_FOLDERS = ["types", "spawnabletypes", "events", "eventspawns"] as const

/** Types merged into one mission file instead of being linked. */
const MERGE_TARGETS: Record<string, string> = { randompresets: "cfgrandompresets.xml", eventgroups: "cfgeventgroups.xml" }

export const isMergeOnly = (ceType: string) => ceType in MERGE_TARGETS

export const CE_TYPE_LABELS: Record<string, string> = {
  types: "types", spawnabletypes: "spawnable", events: "events", eventspawns: "event pos",
  randompresets: "presets", eventgroups: "groups",
}
export const ceTypeLabel = (ceType: string) => CE_TYPE_LABELS[ceType] ?? "other"

/** Mod ids lib/ce_scanner.py gives files in CustomCE that belong to no enabled mod. */
const LOCAL_IDS = new Set(["LOCAL", "ORPHAN"])

/** File name of the linked copy: <mod id>_<file>, only characters a file system takes;
 *  local files keep their own name (_ce_target_name). A LOCAL_ prefix would hide the file
 *  from the scan and make every mod file of the same name look linked. */
export function linkedName(modId: string, filename: string): string {
  return (LOCAL_IDS.has(modId) ? filename : `${modId}_${filename}`).replace(/[^A-Za-z0-9_.-]/g, "")
}

const CORE_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes" ?>
<economycore>
	<classes>
		<rootclass name="DefaultWeapon" />
		<rootclass name="DefaultMagazine" />
		<rootclass name="Inventory_Base" />
		<rootclass name="HouseNoDestruct" reportMemoryLOD="no" />
		<rootclass name="SurvivorBase" act="character" reportMemoryLOD="no" />
		<rootclass name="DZ_LightAI" act="character" reportMemoryLOD="no" />
		<rootclass name="CarScript" act="car" reportMemoryLOD="no" />
	</classes>
	<defaults>
		<default name="log_ce_loop" value="false"/>
		<default name="save_types_startup" value="true"/>
	</defaults>
${CE_FOLDERS.map((f) => `\t<ce folder="CustomCE/${f}">\n\t</ce>`).join("\n")}
</economycore>
`

const exists = async (path: string) => !!(await stat(path).catch(() => null))

/** Mod id of files in CustomCE that belong to no enabled mod (lib/ce_scanner.py). */
export const LOCAL_MOD_ID = "LOCAL"

/** A saved copy of a linked file in CustomCE/.backups (<name>_<YYYYmmdd_HHMMSS>_<reason>.xml). */
export type CeBackup = { path: string; when: string; reason: string }

const pad = (n: number) => String(n).padStart(2, "0")
/** Local time stamp as backup_ce_file writes it: 20250301_101500. */
export function backupStamp(date: Date): string {
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** Backups of one file, newest first, at most 20 (list_ce_backups). */
export function parseBackups(dir: string, filename: string, names: string[]): CeBackup[] {
  const base = filename.replace(/\.xml$/, "")
  const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const pattern = new RegExp(`^${escaped}_(\\d{4})(\\d{2})(\\d{2})_(\\d{2})(\\d{2})(\\d{2})_(\\w+)\\.xml$`)
  return names
    .map((name) => ({ name, m: pattern.exec(name) }))
    .filter((e) => e.m)
    .sort((a, b) => (a.name < b.name ? 1 : -1))
    .slice(0, 20)
    .map(({ name, m }) => ({
      path: join(dir, name),
      when: `${m![1]}-${m![2]}-${m![3]} ${m![4]}:${m![5]}:${m![6]}`,
      reason: m![7]!,
    }))
}

export class CeService {
  constructor(private python: PythonBridge, private instanceDir: string) {}

  async mission(): Promise<string> {
    const path = await missionPath(this.instanceDir)
    if (!path) throw new PythonError("Mission folder not found. Check 'template' in serverDZ.cfg.")
    return path
  }

  /** CustomCE folders and a cfgeconomycore.xml with their ce blocks, when there is none. */
  async setup(mission: string): Promise<void> {
    for (const folder of CE_FOLDERS) await mkdir(join(mission, "CustomCE", folder), { recursive: true })
    const core = join(mission, "cfgeconomycore.xml")
    if (!(await exists(core))) await writeFile(core, CORE_XML)
  }

  /** Where link() puts the copy (CustomCE/<type>/<mod id>_<file>). */
  async linkTarget(file: CeFile): Promise<string> {
    return join(await this.mission(), "CustomCE", file.ce_type, linkedName(file.mod_id, file.filename))
  }

  /** Copies the file to CustomCE/<type>, keeps the snapshot merge tracking compares against,
   *  and registers it in cfgeconomycore.xml. Refuses files that are not valid XML.
   *  keepCopy leaves an existing copy (with the owner's edits) as it is, like "Overwrite? n". */
  async link(file: CeFile, keepCopy = false): Promise<string> {
    const mission = await this.mission()
    await this.setup(mission)
    const valid = await this.python.run("xml_parser.py", ["validate-ce", file.file_path])
    if (valid.code !== 0) throw new PythonError(`${file.filename} is not valid XML and was not linked.`)
    const name = linkedName(file.mod_id, file.filename)
    const folder = `CustomCE/${file.ce_type}`
    const target = join(mission, folder, name)
    await mkdir(dirname(target), { recursive: true })
    // a local file already in CustomCE is linked where it is
    const inPlace = resolve(file.file_path) === resolve(target)
    if (!inPlace && !(keepCopy && (await exists(target)))) await copyFile(file.file_path, target)
    await mkdir(join(dirname(target), ".originals"), { recursive: true })
    await copyFile(file.file_path, join(dirname(target), ".originals", name))
    const res = await this.python.run("xml_parser.py", ["add-ce-file", join(mission, "cfgeconomycore.xml"), name, file.ce_type, folder])
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr) || `Could not register ${name} in cfgeconomycore.xml.`)
    return name
  }

  async mergeTarget(ceType: string): Promise<string> {
    return join(await this.mission(), MERGE_TARGETS[ceType] ?? MERGE_TARGETS.randompresets!)
  }

  /** Entries of the file that exist in the target already (merge_tracking.py check_collisions). */
  async collisions(file: CeFile): Promise<number> {
    const res = await this.python.run("merge_tracking.py", ["check_collisions", file.file_path, await this.mergeTarget(file.ce_type)])
    if (res.code === 0) return 0
    if (res.code !== 2) throw new PythonError(firstLine(res.stderr || res.stdout) || "Could not check the merge.")
    try {
      return (JSON.parse(res.stdout) as unknown[]).length
    } catch {
      return 1
    }
  }

  /** Merges the entries into the mission file; returns merge_tracking.py's summary. */
  async merge(file: CeFile): Promise<string> {
    const res = await this.python.run("merge_tracking.py",
      ["inject", await this.mergeTarget(file.ce_type), file.file_path, file.mod_id, file.mod_name, this.instanceDir])
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr || res.stdout) || "Merge failed.")
    return res.stdout.trim()
  }

  /** Link or merge, by type (ce_activate_file). */
  async activate(file: CeFile): Promise<string> {
    return isMergeOnly(file.ce_type) ? this.merge(file) : this.link(file)
  }

  /** Removes the registration (the copy in CustomCE stays, as in the Bash TUI). */
  async unlink(file: CeFile): Promise<void> {
    const mission = await this.mission()
    const name = file.linked_filename || linkedName(file.mod_id, file.filename)
    const res = await this.python.run("xml_parser.py", ["remove-ce-file", join(mission, "cfgeconomycore.xml"), name])
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr) || `Could not unlink ${name}.`)
  }

  async unmerge(file: CeFile): Promise<void> {
    const res = await this.python.run("merge_tracking.py",
      ["remove", await this.mergeTarget(file.ce_type), file.mod_id, this.instanceDir])
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr || res.stdout) || "Unmerge failed.")
  }

  /** Unlink or unmerge, by type. */
  async deactivate(file: CeFile): Promise<void> {
    return isMergeOnly(file.ce_type) ? this.unmerge(file) : this.unlink(file)
  }

  /** Name under which the file is (or would be) linked (_loot_linked_name). */
  linkedAs(file: CeFile): string {
    if (file.linked_filename) return file.linked_filename
    return LOCAL_IDS.has(file.mod_id) ? file.filename : `${file.mod_id}_${file.filename}`
  }

  /** Path of the linked copy, with the fallbacks older versions produced (_loot_linked_copy_path). */
  async copyPath(file: CeFile): Promise<string> {
    const mission = await this.mission()
    const name = this.linkedAs(file)
    const cleaned = name.replace(/[^A-Za-z0-9_.-]/g, "")
    const candidates = [join(mission, "CustomCE", file.ce_type, name), join(mission, "CustomCE", file.ce_type, cleaned), join(mission, "CustomCE", "types", name)]
    for (const path of candidates) if (await exists(path)) return path
    return candidates[0]!
  }

  /** The file Enter edits: the linked copy when there is one, else the mod's source. */
  async editTarget(file: CeFile): Promise<string> {
    if (file.status === "linked" && !isMergeOnly(file.ce_type)) {
      const copy = await this.copyPath(file)
      if (await exists(copy)) return copy
    }
    return file.file_path
  }

  /** Deletes the linked copy and its registration (_loot_key_delete). */
  async deleteCopy(file: CeFile): Promise<string> {
    const path = await this.copyPath(file)
    if (!(await exists(path))) throw new PythonError(`File does not exist: ${basename(path)}`)
    const mission = await this.mission()
    const res = await this.python.run("xml_parser.py", ["remove-ce-file", join(mission, "cfgeconomycore.xml"), basename(path)])
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr) || `Could not unregister ${basename(path)}.`)
    await rm(path)
    await this.audit("delete", basename(path), "Deleted the linked copy")
    return basename(path)
  }

  // --- ignore list: CustomCE/.ce_ignored.json, keys "<mod id>|<file>" (add_ce_ignore) ---

  private async ignoreFile(): Promise<string> {
    return join(await this.mission(), "CustomCE", ".ce_ignored.json")
  }

  private async ignoredKeys(path: string): Promise<string[]> {
    try {
      const data = JSON.parse(await Bun.file(path).text().catch(() => "{}")) as { ignored?: unknown }
      return Array.isArray(data.ignored) ? data.ignored.filter((k): k is string => typeof k === "string") : []
    } catch {
      return []
    }
  }

  /** Marks the file as ignored (true) or not: ignored files are not offered after a sync. */
  async setIgnored(file: CeFile, ignored: boolean): Promise<void> {
    const path = await this.ignoreFile()
    const key = `${file.mod_id}|${file.filename}`
    const keys = (await this.ignoredKeys(path)).filter((k) => k.toLowerCase() !== key.toLowerCase())
    if (ignored) keys.push(key)
    await mkdir(dirname(path), { recursive: true })
    await writeAtomic(path, JSON.stringify({ ignored: keys }, null, 2) + "\n")
  }

  // --- backups of linked copies: CustomCE/.backups (backup_ce_file, restore_ce_backup) ---

  private async backupDir(): Promise<string> {
    return join(await this.mission(), "CustomCE", ".backups")
  }

  /** Saves a copy of the file; returns its path. */
  async backup(path: string, reason: string, now = new Date()): Promise<string> {
    const dir = await this.backupDir()
    await mkdir(dir, { recursive: true })
    const target = join(dir, `${basename(path).replace(/\.xml$/, "")}_${backupStamp(now)}_${reason}.xml`)
    await copyFile(path, target)
    await this.audit("backup", basename(path), `Created backup: ${basename(target)}`)
    return target
  }

  async backups(path: string): Promise<CeBackup[]> {
    const dir = await this.backupDir()
    const names = await readdir(dir).catch(() => [] as string[])
    return parseBackups(dir, basename(path), names)
  }

  /** Puts a backup back; the current state is saved first (reason "prerestore"). */
  async restore(backup: CeBackup, target: string): Promise<void> {
    if (await exists(target)) await this.backup(target, "prerestore")
    await copyFile(backup.path, target)
    await this.audit("restore", basename(target), `Restored from: ${basename(backup.path)}`)
  }

  /** data/state/ce_audit.log, as log_ce_action writes it. */
  private async audit(action: string, filename: string, message: string): Promise<void> {
    const dir = join(this.instanceDir, "data", "state")
    await mkdir(dir, { recursive: true })
    const now = new Date()
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`
    await appendFile(join(dir, "ce_audit.log"), `[${stamp}] ${action.toUpperCase()}: ${filename} - ${message}\n`)
  }
}

/** Short text for a list row: "<mod> · <type> · <file>". */
export const ceFileText = (file: CeFile) => `${file.mod_name} · ${ceTypeLabel(file.ce_type)} · ${basename(file.filename)}`
