// Loot economy files of an instance and the types.xml editor behind them.
// Port of types_selection_menu (lib/config.sh) and config_xml_editor
// (lib/types.sh); the XML work stays in lib/xml_parser.py.
import { copyFile, readdir, stat } from "node:fs/promises"
import { basename, join } from "node:path"
import { missionPath } from "./modfiles"
import { PythonError, type PythonBridge } from "./python"
import { firstLine } from "./docker"

export type LootFile = { label: string; path: string; group: "types" | "core" | "db" | "config" }

/** db/ files and mission configs the Bash menu offers, in its order. */
const DB_FILES = ["globals.xml", "events.xml", "economy.xml", "messages.xml"]
const MISSION_CONFIGS = [
  "cfgspawnabletypes.xml", "cfgeventspawns.xml", "cfgrandompresets.xml", "cfgeventgroups.xml",
  "cfgeffectarea.xml", "cfgweather.xml", "cfgplayerspawnpoints.xml", "cfgignorelist.xml",
  "cfggameplay.json", "cfglimitsdefinition.xml", "mapgrouppos.xml", "mapgroupproto.xml",
]
const TYPES_SEARCH_DEPTH = 8 // find -maxdepth 8 in find_types_xml

const isFile = async (path: string) => (await stat(path).catch(() => null))?.isFile() ?? false

async function findFile(dir: string, name: string, depth: number): Promise<string | null> {
  if (depth < 0) return null
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  if (entries.some((e) => e.isFile() && e.name === name)) return join(dir, name)
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const found = await findFile(join(dir, entry.name), name, depth - 1)
    if (found) return found
  }
  return null
}

/** Main types.xml: db/ of the mission, anywhere in the mission, anywhere in the instance (find_types_xml). */
export async function findTypesXml(instanceDir: string, mission?: string | null): Promise<string | null> {
  const root = mission === undefined ? await missionPath(instanceDir) : mission
  if (root) {
    const db = join(root, "db", "types.xml")
    if (await isFile(db)) return db
    const inMission = await findFile(root, "types.xml", TYPES_SEARCH_DEPTH)
    if (inMission) return inMission
  }
  return findFile(instanceDir, "types.xml", TYPES_SEARCH_DEPTH - 1)
}

/** Files of the loot menu that exist, in the order of the Bash menu. */
export async function lootFiles(instanceDir: string): Promise<LootFile[]> {
  const mission = await missionPath(instanceDir)
  const files: LootFile[] = []
  const types = await findTypesXml(instanceDir, mission)
  if (types) files.push({ label: "Main economy (types.xml)", path: types, group: "types" })
  if (!mission) return files
  const core = join(mission, "cfgeconomycore.xml")
  if (await isFile(core)) files.push({ label: "Economy core (cfgeconomycore.xml)", path: core, group: "core" })
  for (const name of DB_FILES) {
    const path = join(mission, "db", name)
    if (await isFile(path)) files.push({ label: name, path, group: "db" })
  }
  for (const name of MISSION_CONFIGS) {
    const path = join(mission, name)
    if (await isFile(path)) files.push({ label: name, path, group: "config" })
  }
  return files
}

export type LootFlags = {
  count_in_map: string; count_in_hoarder: string; count_in_cargo: string
  count_in_player: string; crafted: string; deloot: string
}

/** One <type> as xml_parser.py query prints it; *_v are the values in the .vanilla copy. */
export type LootItem = {
  name: string; category: string; usages: string; tiers: string; flags: LootFlags
  nominal: string; min: string; lifetime: string; restock: string
  nominal_v: string; min_v: string; lifetime_v: string; restock_v: string
}

export type LootFilter = { name?: string; category?: string; usage?: string; tier?: string }

export type LootMetadata = { categories: string[]; usages: string[]; tiers: string[] }

/** Fields the editor changes; the same four as _edit_xml_item. */
export const LOOT_FIELDS = ["nominal", "min", "lifetime", "restock"] as const
export type LootField = (typeof LOOT_FIELDS)[number]

export const LOOT_FIELD_LABELS: Record<LootField, string> = {
  nominal: "Nominal", min: "Min", lifetime: "Lifetime", restock: "Restock",
}

const MAX_LOOT_VALUE = 3_888_000 // 45 days in seconds: the longest lifetime DayZ ships with

/** Error text for a value, or null when it can be written. min must not be above nominal. */
export function checkLootValue(item: LootItem, field: LootField, value: string): string | null {
  if (!/^\d+$/.test(value)) return "Enter a whole number, 0 or more."
  if (Number(value) > MAX_LOOT_VALUE) return `At most ${MAX_LOOT_VALUE}.`
  if (field === "min" && Number(value) > Number(item.nominal)) return `Min can not be above nominal (${item.nominal}).`
  if (field === "nominal" && Number(value) < Number(item.min)) return `Nominal can not be below min (${item.min}).`
  return null
}

export const vanillaPath = (xml: string) => `${xml}.vanilla`

/** Flag names that are set, for the detail line. */
export function setFlags(flags: LootFlags): string[] {
  const labels: [keyof LootFlags, string][] = [
    ["count_in_map", "Map"], ["count_in_hoarder", "Hoarder"], ["count_in_cargo", "Cargo"],
    ["count_in_player", "Player"], ["crafted", "Crafted"], ["deloot", "DeLoot"],
  ]
  return labels.filter(([key]) => flags[key] === "1").map(([, label]) => label)
}

export class LootService {
  constructor(private python: PythonBridge) {}

  /** True for a types file (also fragments and mod files named like one). */
  async isTypes(path: string): Promise<boolean> {
    const res = await this.python.run("xml_parser.py", ["is-types", path])
    return res.code === 0 && res.stdout.trim() === "true"
  }

  /** Keeps the untouched file as <file>.vanilla the first time it is opened, as config_xml_editor does. */
  async ensureVanilla(path: string): Promise<void> {
    if (!(await isFile(vanillaPath(path)))) await copyFile(path, vanillaPath(path))
  }

  metadata(path: string): Promise<LootMetadata> {
    return this.python.json<LootMetadata>("xml_parser.py", ["metadata", path])
  }

  query(path: string, filter: LootFilter = {}): Promise<LootItem[]> {
    const args = ["query", path]
    if (filter.name) args.push("--name", filter.name)
    if (filter.category) args.push("--cat", filter.category)
    if (filter.usage) args.push("--usage", filter.usage)
    if (filter.tier) args.push("--tier", filter.tier)
    args.push("--vanilla", vanillaPath(path))
    return this.python.json<LootItem[]>("xml_parser.py", args)
  }

  /** Writes one field after checking it; throws with the reason when it can not. */
  async update(path: string, item: LootItem, field: LootField, value: string): Promise<void> {
    const problem = checkLootValue(item, field, value)
    if (problem) throw new PythonError(problem)
    const res = await this.python.run("xml_parser.py", ["update", path, "--item", item.name, "--key", field, "--val", value])
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr) || `Could not write ${basename(path)}.`)
  }
}
