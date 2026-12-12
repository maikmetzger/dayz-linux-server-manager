// Directory listings and small file operations for the file browser (logs,
// mod configs). Port of lib/file_browser.sh; no UI code in here.
import { copyFile, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises"
import { join } from "node:path"

export type FileEntry = {
  name: string
  path: string
  isDir: boolean
  size: number
  modified: Date
  /** Birth time; null when the filesystem does not keep one. */
  created: Date | null
  /** Files directly inside a folder (0 for files). */
  fileCount: number
}

/** all: files and folders, editable; folders: only folders; view: read only. */
export type BrowseMode = "all" | "folders" | "view"

export type ListOptions = {
  mode?: BrowseMode
  /** Names to leave out (system folders), like the ignore pattern of fb_browse_dir. */
  ignore?: RegExp
  /** Search filter on the name. */
  filter?: RegExp
}

async function countFiles(dir: string): Promise<number> {
  try {
    const entries = await readdir(dir, { withFileTypes: true })
    return entries.filter((e) => e.isFile()).length
  } catch {
    return 0
  }
}

/** Folders first, then by name without regard to case. */
function byKindAndName(a: FileEntry, b: FileEntry): number {
  if (a.isDir !== b.isDir) return a.isDir ? -1 : 1
  return a.name.localeCompare(b.name, undefined, { sensitivity: "base" })
}

/** Entries of a folder, folders first; hidden names are skipped like in the Bash browser. */
export async function listDir(dir: string, options: ListOptions = {}): Promise<FileEntry[]> {
  const names = (await readdir(dir)).filter((name) => !name.startsWith("."))
  const entries: FileEntry[] = []
  for (const name of names) {
    if (options.ignore?.test(name) || (options.filter && !options.filter.test(name))) continue
    const path = join(dir, name)
    let info
    try {
      info = await stat(path)
    } catch {
      continue // removed while listing, or a broken link
    }
    const isDir = info.isDirectory()
    if (options.mode === "folders" && !isDir) continue
    entries.push({
      name, path, isDir, size: isDir ? 0 : info.size, modified: info.mtime,
      created: info.birthtimeMs > 0 ? info.birthtime : null,
      fileCount: isDir ? await countFiles(path) : 0,
    })
  }
  return entries.sort(byKindAndName)
}

const KIB = 1024
const MIB = KIB * KIB

/** Bytes as "3.1M", "1.9K" or "10B", same as _fb_size_str (rounded down to one decimal). */
export function sizeText(bytes: number): string {
  const tenth = (value: number, unit: number) => `${Math.floor(value / unit)}.${Math.floor((value % unit) * 10 / unit)}`
  if (bytes > MIB) return `${tenth(bytes, MIB)}M`
  if (bytes > KIB) return `${tenth(bytes, KIB)}K`
  return `${bytes}B`
}

/** "2026-01-02 03:04:05" in local time, "-" for null. */
export function timeText(date: Date | null): string {
  if (!date) return "-"
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

/** Error text for a new entry name, null when it is fine. */
export function checkNewName(name: string): string | null {
  if (!name) return "Enter a name."
  if (name.includes("/")) return "The name must not contain '/'."
  if (name === "." || name === "..") return "Not a valid name."
  return null
}

export async function createEntry(dir: string, name: string, kind: "file" | "folder"): Promise<void> {
  const path = join(dir, name)
  if (kind === "folder") await mkdir(path, { recursive: true })
  else await writeFile(path, "", { flag: "a" }) // like touch: keeps an existing file
}

export async function removeEntry(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true })
}

export function isBackup(path: string): boolean {
  return path.endsWith(".bak")
}

/** Copies a .bak over its original; returns the original's path. */
export async function restoreBackup(path: string): Promise<string> {
  if (!isBackup(path)) throw new Error("Not a backup file")
  const original = path.slice(0, -".bak".length)
  await copyFile(path, original)
  return original
}

/** Keeps a copy as FILE.bak before an edit (fb_edit_file_nano). */
export async function backupBeforeEdit(path: string): Promise<void> {
  await copyFile(path, `${path}.bak`)
}

/** Commands that follow a log: the container output or a file. */
export function containerLogCommand(docker: string, container: string, tail = 100): string[] {
  return [docker, "logs", "-f", `--tail=${tail}`, container]
}

export function fileTailCommand(path: string, lines = 200): string[] {
  return ["tail", "-n", String(lines), "-F", path]
}
