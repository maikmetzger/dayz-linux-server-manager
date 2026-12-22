// Instance discovery in the servers volume: every folder with a
// .dayz-instance marker is an instance (see lib/instance_files.sh).
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { containerName } from "./docker"

export type Instance = {
  name: string
  dir: string
  container: string
  port: string
  queryPort: string
  hostNetwork: boolean
}

const MARKER = ".dayz-instance"

/** KEY=VALUE lines as written by the marker and .env files; quotes around values are dropped. */
export function parseKeyValue(text: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (!line || line.startsWith("#")) continue
    const eq = line.indexOf("=")
    if (eq <= 0) continue
    const value = line.slice(eq + 1).trim().replace(/^(["'])(.*)\1$/, "$2")
    result[line.slice(0, eq).trim()] = value
  }
  return result
}

/** Marker values win, .env fills gaps (same order as collect_presets_from_dir). */
export function instanceFromFiles(dir: string, folder: string, marker: string, env: string): Instance {
  const m = parseKeyValue(marker)
  const e = parseKeyValue(env)
  const name = m.INSTANCE_NAME || e.INSTANCE_NAME || folder
  return {
    name,
    dir,
    container: containerName(name),
    port: m.DZ_PORT || e.DZ_PORT || "",
    queryPort: m.DZ_QUERY_PORT || e.DZ_QUERY_PORT || "",
    hostNetwork: (m.HOST_NETWORK || "yes") === "yes",
  }
}

async function readText(path: string): Promise<string | null> {
  const file = Bun.file(path)
  try {
    return (await file.exists()) ? await file.text() : null
  } catch {
    return null // unreadable (wrong owner): treated like a missing file
  }
}

/** Instances directly below root, sorted by name. Hidden folders (.manager) are skipped. */
export async function scanInstances(root: string): Promise<Instance[]> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const found: Instance[] = []
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue
    const dir = join(root, entry.name)
    const marker = await readText(join(dir, MARKER))
    if (marker === null) continue
    const env = (await readText(join(dir, ".env"))) ?? ""
    found.push(instanceFromFiles(dir, entry.name, marker, env))
  }
  return found.sort((a, b) => a.name.localeCompare(b.name))
}
