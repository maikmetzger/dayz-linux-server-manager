// Mod names from the Steam API (prefetch_mod_names in lib/mods.sh): one
// request for all unknown IDs, results kept in the shared name cache file.

export const STEAM_FILE_DETAILS_URL = "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/"
const REQUEST_TIMEOUT_MS = 5000 // same as curl --max-time 5 in the Bash version

export type FetchLike = (url: string, init: RequestInit) => Promise<{ ok: boolean; json(): Promise<unknown> }>

type Details = { response?: { publishedfiledetails?: { publishedfileid?: string; title?: string }[] } }

/** Titles for the given IDs; an empty map when Steam is unreachable. */
export async function fetchModNames(ids: string[], fetchImpl: FetchLike = fetch): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  if (ids.length === 0) return names
  const form = new URLSearchParams({ itemcount: String(ids.length) })
  ids.forEach((id, i) => form.set(`publishedfileids[${i}]`, id))
  try {
    const res = await fetchImpl(STEAM_FILE_DETAILS_URL, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) return names
    const details = ((await res.json()) as Details)?.response?.publishedfiledetails ?? []
    for (const item of details) {
      const title = String(item.title ?? "").replace(/\n/g, " ").trim()
      if (item.publishedfileid && title) names.set(String(item.publishedfileid), title)
    }
  } catch {
    // offline or timeout: the table keeps "Workshop <id>"
  }
  return names
}

/** The cache file with new names added or replaced (format "id|name" per line). */
export function mergeNameCache(text: string, names: Map<string, string>): string {
  const merged = new Map<string, string>()
  for (const line of text.split("\n")) {
    const bar = line.indexOf("|")
    if (bar > 0) merged.set(line.slice(0, bar), line.slice(bar + 1))
  }
  for (const [id, name] of names) merged.set(id, name)
  return [...merged].map(([id, name]) => `${id}|${name}\n`).join("")
}
