// Live numbers of a running server for the dashboard: `docker stats` lines
// and the uptime in Docker's status text. No UI code in here.

export type StatsSample = {
  /** Percent of one core, can exceed 100 on several cores. */
  cpu: number
  memUsed: string
  memLimit: string
  memPercent: number
}

export const STATS_FORMAT = "{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

// docker stats clears the screen before each refresh, even with --format
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]/g

function percent(text: string | undefined): number | null {
  const value = Number.parseFloat((text ?? "").replace("%", ""))
  return Number.isFinite(value) ? value : null
}

/** "1.2GiB" -> "1.2G", "512MiB" -> "512M", "0B" -> "0B". */
export function shortSize(text: string): string {
  const match = /^([\d.]+)\s*([KMGT]?)i?B$/.exec(text.trim())
  if (!match) return text.trim()
  const [, number, unit] = match
  return `${number}${unit || "B"}`
}

const ONE_DECIMAL_BELOW = 10 // "2.3G" but "15G": a big value fits four glyphs

/** "2.29G" -> "2.3G", "15.6G" -> "16G": short enough for a dashboard number. */
export function compactSize(size: string): string {
  const match = /^([\d.]+)([A-Z]+)$/.exec(size)
  if (!match) return size
  const value = Number.parseFloat(match[1]!)
  const text = value < ONE_DECIMAL_BELOW ? String(Math.round(value * 10) / 10) : String(Math.round(value))
  return text + match[2]
}

/** One line of `docker stats --format STATS_FORMAT`; null for blank or garbled lines. */
export function parseStatsLine(line: string): StatsSample | null {
  const [cpuText, usage, memText] = line.replace(ANSI, "").trim().split("\t")
  const cpu = percent(cpuText)
  const memPercent = percent(memText)
  const [used, limit] = (usage ?? "").split("/")
  if (cpu === null || memPercent === null || !used || !limit) return null
  return { cpu, memUsed: shortSize(used), memLimit: shortSize(limit), memPercent }
}

const UNIT_SHORT: Record<string, string> = {
  second: "s", minute: "m", hour: "h", day: "d", week: "w", month: "mo", year: "y",
}

/** Docker's "Up 2 hours (healthy)" -> "2h"; null when the container is not up. */
export function uptimeShort(statusText: string): string | null {
  const match = /^Up (.+?)(?: \(.*\))?$/.exec(statusText.trim())
  if (!match) return null
  const text = match[1]!.toLowerCase()
  if (text.startsWith("less than")) return "0s"
  const parts = /^(\d+|about an?|an?)\s+(second|minute|hour|day|week|month|year)s?$/.exec(text)
  if (!parts) return null
  const count = /^\d+$/.test(parts[1]!) ? parts[1] : "1"
  return `${count}${UNIT_SHORT[parts[2]!]}`
}
