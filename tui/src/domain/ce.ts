// Central Economy files of mods: link them into the mission (CustomCE plus a
// cfgeconomycore.xml entry) or merge them (random presets, event groups), and
// undo both. Port of ce_activate_file, register_modular_loot,
// unregister_modular_loot, merge_ce_file_python and unmerge_ce_file_python
// (lib/mod_config.sh); the XML work stays in lib/xml_parser.py and
// lib/merge_tracking.py.
import { copyFile, mkdir, stat, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { firstLine } from "./docker"
import { missionPath } from "./modfiles"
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

/** File name of the linked copy: <mod id>_<file>, only characters a file system takes (_ce_target_name). */
export function linkedName(modId: string, filename: string): string {
  return `${modId}_${filename}`.replace(/[^A-Za-z0-9_.-]/g, "")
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

  /** Copies the file to CustomCE/<type>, keeps the snapshot merge tracking compares against,
   *  and registers it in cfgeconomycore.xml. Refuses files that are not valid XML. */
  async link(file: CeFile): Promise<string> {
    const mission = await this.mission()
    await this.setup(mission)
    const valid = await this.python.run("xml_parser.py", ["validate-ce", file.file_path])
    if (valid.code !== 0) throw new PythonError(`${file.filename} is not valid XML and was not linked.`)
    const name = linkedName(file.mod_id, file.filename)
    const folder = `CustomCE/${file.ce_type}`
    const target = join(mission, folder, name)
    await mkdir(dirname(target), { recursive: true })
    await copyFile(file.file_path, target)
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
}

/** Short text for a list row: "<mod> · <type> · <file>". */
export const ceFileText = (file: CeFile) => `${file.mod_name} · ${ceTypeLabel(file.ce_type)} · ${basename(file.filename)}`
