// Steam Workshop search and mod details through lib/workshop_search.py.
// Port of the fetching side of workshop_browser (lib/workshop.sh): search
// pages, details of one mod, the dependency chain to add with it, and the
// framework/conflict rules from workshop_rules.json.
import { firstLine } from "./docker"
import { PythonError, type PythonBridge } from "./python"

/** One mod as workshop_search.py prints it (search results and --details). */
export type WorkshopItem = {
  id: string
  name: string
  author?: string
  subscribers?: number
  subscribers_f?: string
  size?: string
  updated?: number
  created?: number
  description_clean?: string
  description?: string
  images?: string[]
  dependencies?: string[]
  dependency_names?: string[]
  rating_stars?: number | string
  rating_count?: number | string
}

export const SORTS = [
  { id: "trend", label: "Trend" },
  { id: "mostsubscribed", label: "Subscribers (most)" },
  { id: "mostsubscribed_asc", label: "Subscribers (fewest)" },
  { id: "newestfirst", label: "Newest first" },
  { id: "lastupdated", label: "Last updated" },
  { id: "relevance", label: "Relevance" },
] as const
export type SortId = (typeof SORTS)[number]["id"]

export type SearchMode = "title" | "author"

export type WorkshopQuery = { text: string; sort: SortId; mode: SearchMode; page: number }

export const DEFAULT_QUERY: WorkshopQuery = { text: "DayZ", sort: "mostsubscribed", mode: "title", page: 1 }

export const sortLabel = (sort: SortId) => SORTS.find((s) => s.id === sort)?.label ?? sort

export const steamUrl = (id: string) => `https://steamcommunity.com/sharedfiles/filedetails/?id=${id}`

export type WorkshopRules = { frameworks: Set<string>; conflicts: Set<string> }

/** Frameworks and mods with known conflicts from workshop_rules.json (_ws_load_rules). */
export function parseRules(json: string): WorkshopRules {
  try {
    const rules = JSON.parse(json) as { frameworks?: unknown; incompatibilities?: unknown }
    const frameworks = Array.isArray(rules.frameworks) ? rules.frameworks.map(String) : []
    const conflicts = rules.incompatibilities && typeof rules.incompatibilities === "object"
      ? Object.keys(rules.incompatibilities) : []
    return { frameworks: new Set(frameworks), conflicts: new Set(conflicts) }
  } catch {
    return { frameworks: new Set(), conflicts: new Set() }
  }
}

/** Date of a Steam timestamp as YYYY-MM-DD (UTC), "-" when unknown. */
export function dateText(seconds: number | undefined): string {
  if (!seconds) return "-"
  return new Date(seconds * 1000).toISOString().slice(0, 10)
}

export function ratingText(item: WorkshopItem): string {
  const stars = Number(item.rating_stars)
  if (!item.rating_stars && item.rating_stars !== 0) return "-"
  if (!Number.isFinite(stars)) return String(item.rating_stars)
  return `${"★".repeat(Math.round(stars))}${"☆".repeat(5 - Math.round(stars))}`
}

/** Plain description: BBCode is already cleaned by workshop_search.py; *bold* and _italic_ markers go. */
export function descriptionText(item: WorkshopItem): string {
  return (item.description_clean ?? item.description ?? "").replace(/\r/g, "").replace(/\*([^*\n]*)\*/g, "$1")
}

export type ChainEntry = { id: string; name: string }

export class WorkshopService {
  constructor(private python: PythonBridge, private rulesFile: string) {}

  /** One page of results; Steam has no ascending subscriber sort, so that one is sorted here. */
  async search(query: WorkshopQuery, count: number, clearCache = false): Promise<WorkshopItem[]> {
    const sort = query.sort === "mostsubscribed_asc" ? "mostsubscribed" : query.sort
    const args = ["--search", query.text || DEFAULT_QUERY.text, "--sort", sort, "--num", String(count),
      "--page", String(query.page), "--mode", query.mode]
    if (clearCache) args.push("--clear")
    const items = await this.list(args)
    return query.sort === "mostsubscribed_asc"
      ? [...items].sort((a, b) => (a.subscribers ?? 0) - (b.subscribers ?? 0))
      : items
  }

  /** Details of one mod, null when Steam does not know it. */
  async details(id: string): Promise<WorkshopItem | null> {
    return (await this.list(["--details", id]))[0] ?? null
  }

  /** The mod and everything it needs, dependencies first; updates the dependency rules on the way. */
  async chain(id: string): Promise<ChainEntry[]> {
    const items = await this.list(["--details", id, "--recursive", "--update-rules", this.rulesFile])
    return items.map((i) => ({ id: String(i.id), name: i.name || `Mod ${i.id}` }))
  }

  async rules(): Promise<WorkshopRules> {
    const file = Bun.file(this.rulesFile)
    return parseRules((await file.exists()) ? await file.text() : "{}")
  }

  private async list(args: string[]): Promise<WorkshopItem[]> {
    const res = await this.python.run("workshop_search.py", args)
    if (res.code !== 0) throw new PythonError(firstLine(res.stderr) || "Steam did not answer.")
    try {
      const data = JSON.parse(res.stdout) as unknown
      return Array.isArray(data) ? (data as WorkshopItem[]).map((i) => ({ ...i, id: String(i.id) })) : []
    } catch {
      throw new PythonError("Steam did not answer (no JSON).")
    }
  }
}
