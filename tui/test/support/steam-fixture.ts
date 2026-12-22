// Fake answers of lib/workshop_search.py: a search page, details and the
// dependency chain (--recursive lists the dependencies first).
import type { RunResult } from "../../src/domain/process"
import type { WorkshopItem } from "../../src/domain/workshop"

export const CF = "1559212036"
export const BBP = "1710977250" // needs CF
export const EXP = "2116151222" // conflicts in the rules
export const TRADER = "1590841260"

const mod = (id: string, name: string, subscribers: number, extra: Partial<WorkshopItem> = {}): WorkshopItem => ({
  id, name, author: "Someone", subscribers, subscribers_f: subscribers.toLocaleString("de-DE"), size: "12.5 MB",
  updated: 1735689600, created: 1704067200, rating_stars: 4, rating_count: 120,
  description_clean: `${name} does things.\n>> Features\nMore text here.`, dependencies: [], dependency_names: [], ...extra,
})

export const ITEMS: WorkshopItem[] = [
  mod(CF, "Community Framework", 900000),
  mod(BBP, "BaseBuildingPlus", 400000, { dependencies: [CF], dependency_names: ["Community Framework"] }),
  mod(EXP, "DayZ-Expansion", 700000),
  mod(TRADER, "Trader", 200000),
]

export const RULES = JSON.stringify({ frameworks: [CF], incompatibilities: { [EXP]: ["x"] } })

const ok = (data: unknown): RunResult => ({ code: 0, stdout: JSON.stringify(data), stderr: "" })

/** runner.answer for workshop_search.py; `calls` collects the argv of every call. */
export function steamAnswers(calls: string[][] = [], items = ITEMS) {
  return (cmd: string[]): RunResult | undefined => {
    if (!cmd[1]?.endsWith("workshop_search.py")) return undefined
    const args = cmd.slice(2)
    calls.push(args)
    const at = (flag: string) => args[args.indexOf(flag) + 1]!
    if (args.includes("--details")) {
      const found = items.find((i) => i.id === at("--details"))
      if (!found) return ok([])
      if (!args.includes("--recursive")) return ok([found])
      const deps = items.filter((i) => found.dependencies?.includes(i.id))
      return ok([...deps, found])
    }
    const text = at("--search").toLowerCase()
    const hits = items.filter((i) => text === "dayz" || i.name.toLowerCase().includes(text))
    return ok(hits.slice(0, Number(at("--num"))))
  }
}
