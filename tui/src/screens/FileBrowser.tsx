// File browser inside a screen (logs, mod configs). Port of fb_browse_dir:
// folders open with Enter, files are followed live (tail -F); in "all" mode
// entries can be created, deleted, edited with nano (keeping FILE.bak) and
// restored from a .bak. Esc at the top folder goes to the screen.
import { createEffect, createSignal, on, Show } from "solid-js"
import { basename, dirname, relative } from "node:path"
import {
  backupBeforeEdit, checkNewName, createEntry, fileTailCommand, isBackup, listDir, removeEntry, restoreBackup,
  sizeText, timeText, type BrowseMode, type FileEntry,
} from "../domain/files"
import { useApp } from "../app/context"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { PASS, useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"
import { LogPane } from "./LogPane"
import { errorText } from "../app/errors"

const COLUMNS: Column[] = [
  { title: "Name", grow: 1 },
  { title: "Size", width: 9 },
  { title: "Created", width: 20 },
  { title: "Modified", width: 20 },
]

const UP = ".."

export type FileBrowserProps = {
  root: string
  title: string
  mode?: BrowseMode
  /** What the top folder lists; deeper folders use mode (Mod configs: only folders at the top). */
  rootMode?: BrowseMode
  /** Hidden names at the top folder only (Mod configs: storage_*, DataCache, users). */
  ignore?: RegExp
  /** Enter on a file edits it in nano instead of showing it (l still shows it). */
  enterEdits?: boolean
  extraKeys?: KeyHint[]
}

/** Table cells of one entry; folders show their file count in the size column. */
export function entryCells(entry: FileEntry): Cell[] {
  if (entry.name === UP) return [{ text: "../", color: theme.info }, { text: "" }, { text: "" }, { text: "" }]
  if (entry.isDir) {
    return [
      { text: `${entry.name}/`, color: theme.info },
      { text: `${entry.fileCount} files`, color: theme.dim },
      { text: "-", color: theme.faint },
      { text: timeText(entry.modified), color: theme.dim },
    ]
  }
  return [
    { text: entry.name, color: isBackup(entry.path) ? theme.dim : theme.text },
    { text: sizeText(entry.size), color: theme.dim },
    { text: timeText(entry.created), color: theme.dim },
    { text: timeText(entry.modified), color: theme.dim },
  ]
}

const upEntry = (dir: string): FileEntry =>
  ({ name: UP, path: dirname(dir), isDir: true, size: 0, modified: new Date(0), created: null, fileCount: 0 })

export function FileBrowser(props: FileBrowserProps) {
  const app = useApp()
  const overlay = useOverlay()
  const [dir, setDir] = createSignal(props.root)
  const atRoot = () => relative(props.root, dir()) === ""
  const mode = () => (atRoot() ? props.rootMode ?? props.mode : props.mode) ?? "all"
  const editable = () => mode() === "all"
  const [entries, setEntries] = createSignal<FileEntry[]>([])
  const [selected, setSelected] = createSignal(0)
  const [filter, setFilter] = createSignal("")
  const [error, setError] = createSignal("")
  const [viewing, setViewing] = createSignal<string>()

  const rows = () => (atRoot() ? entries() : [upEntry(dir()), ...entries()])
  const current = () => rows()[selected()]

  async function scan() {
    try {
      const pattern = filter() ? new RegExp(filter(), "i") : undefined
      setEntries(await listDir(dir(), { mode: mode(), ignore: atRoot() ? props.ignore : undefined, filter: pattern }))
      setError("")
    } catch (err) {
      setEntries([])
      setError(err instanceof Error ? err.message : String(err))
    }
    setSelected((s) => Math.max(0, Math.min(s, rows().length - 1)))
  }
  createEffect(on([dir, filter], () => void scan()))

  function enter(path: string) {
    setSelected(0)
    setDir(path)
  }

  function open(entry: FileEntry | undefined) {
    if (!entry) return
    if (entry.name === UP) return goUp()
    if (entry.isDir) return enter(entry.path)
    if (props.enterEdits) return void guarded("Edit", () => edit(entry))
    setViewing(entry.path)
  }

  function goUp(): boolean {
    if (atRoot()) return false
    const from = basename(dir())
    setDir(dirname(dir()))
    queueMicrotask(() => setSelected(Math.max(0, rows().findIndex((e) => e.name === from))))
    return true
  }

  async function askFilter() {
    const value = await overlay.prompt("Filter list", "Search pattern (regex), empty for all:", {
      initial: filter(),
      validate: (v) => { try { new RegExp(v); return null } catch { return "Not a valid pattern." } },
    })
    if (value !== null) { setSelected(0); setFilter(value) }
  }

  // File system errors (EISDIR, a log rotated away) become an alert, not a crash
  async function guarded(name: string, action: () => Promise<void>) {
    try {
      await action()
    } catch (error) {
      await overlay.alert(`${name} failed`, errorText(error), "error")
      await scan().catch(() => undefined)
    }
  }

  async function createNew() {
    const kind = await overlay.choose("New entry", `Create in ${basename(dir())}:`, ["File", "Folder"])
    if (kind === null) return
    const name = await overlay.prompt(kind === 0 ? "New file" : "New folder", "Name:", { validate: checkNewName })
    if (name === null) return
    await createEntry(dir(), name, kind === 0 ? "file" : "folder")
    overlay.toast("Created", name)
    await scan()
  }

  async function remove(entry: FileEntry | undefined) {
    if (!entry || entry.name === UP) return
    if (!(await overlay.confirm("Delete", `Delete '${entry.name}'${entry.isDir ? " and everything in it" : ""}?`, "Delete"))) return
    await removeEntry(entry.path)
    overlay.toast("Deleted", entry.name)
    await scan()
  }

  async function restore(entry: FileEntry | undefined) {
    if (!entry || !isBackup(entry.path)) return
    if (!(await overlay.confirm("Restore backup", "Restore this backup? It overwrites the current file.", "Restore"))) return
    const original = await restoreBackup(entry.path)
    overlay.toast("Restored", basename(original))
    await scan()
  }

  async function edit(entry: FileEntry | undefined) {
    if (!entry || entry.isDir) return
    await backupBeforeEdit(entry.path)
    await app.openTerminal(["nano", entry.path])
    await scan()
  }

  useKeys((key) => {
    if (viewing()) {
      if (key.name === "escape" || key.name === "q" || key.name === "backspace") return void setViewing(undefined)
      return PASS
    }
    const count = rows().length
    switch (key.name) {
      case "up": return void (count && setSelected((s) => (s - 1 + count) % count))
      case "down": return void (count && setSelected((s) => (s + 1) % count))
      case "return": return open(current())
      case "backspace": return void goUp()
      case "escape": return goUp() ? undefined : PASS
      case "/": return void askFilter()
      case "c": return void (filter() && setFilter(""))
      case "l": return void (current() && !current()!.isDir && setViewing(current()!.path))
    }
    if (!editable()) return PASS
    switch (key.name) {
      case "n": return void guarded("Create", createNew)
      case "d": return void guarded("Delete", () => remove(current()))
      case "r": return void guarded("Restore", () => restore(current()))
      case "e": return void guarded("Edit", () => edit(current()))
    }
    return PASS
  })

  const crumb = () => {
    const rel = relative(props.root, dir())
    return rel ? `${basename(props.root)}/${rel}` : basename(props.root)
  }
  const keys = (): KeyHint[] => [
    { key: "enter", label: props.enterEdits && current() && !current()!.isDir ? "edit" : "open" },
    ...(props.enterEdits ? [{ key: "l", label: "view" }] : []),
    { key: "/", label: "filter" },
    ...(filter() ? [{ key: "c", label: "clear" }] : []),
    ...(editable() ? [
      ...(props.enterEdits ? [] : [{ key: "e", label: "edit" }]), { key: "n", label: "new" }, { key: "d", label: "delete" },
      ...(current() && isBackup(current()!.path) ? [{ key: "r", label: "restore" }] : []),
    ] : []),
    ...(props.extraKeys ?? []),
  ]

  return (
    // keyed: the pane keeps its own path while it closes (viewing() is already undefined then)
    <Show when={!viewing()} fallback={
      <Show when={viewing()} keyed>
        {(path) => (
          <LogPane title={basename(path)} command={fileTailCommand(path)} emptyText="The file is empty."
            extraKeys={[{ key: "esc", label: "files" }]} />
        )}
      </Show>
    }>
      <box flexDirection="column" flexGrow={1}>
        <box flexDirection="column" flexGrow={1} padding={1}>
          <Panel title={props.title} hint={filter() ? `${crumb()} · filter "${filter()}"` : crumb()} flexShrink={1}>
            <Show when={!error()} fallback={<text fg={theme.error}>{error()}</text>}>
              <Table columns={COLUMNS} rows={rows().map(entryCells)} selected={rows().length ? selected() : undefined}
                shrink onSelect={setSelected} onActivate={(i) => open(rows()[i])}
                emptyText={filter() ? "Nothing matches the filter." : "This folder is empty."} />
            </Show>
          </Panel>
        </box>
        <KeyBar keys={keys()} />
      </box>
    </Show>
  )
}
