// Mod Manager of one instance: load order, client/server type, add, remove,
// sync into the container. Port of mod_manager in server-manager.sh; the
// mod details and CE file dialogs still open the classic screens.
import { createSignal, For, onMount, Show } from "solid-js"
import { isRunning, statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { MOD_INFO_ADD } from "../domain/legacy"
import type { ModType } from "../domain/mods"
import { syncText, type ModListState, type ModRow } from "../domain/modservice"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const OUTPUT_LINES = 200 // kept lines of sync output, older ones scroll away
const WORKSHOP_ID = /^\d+$/

const COLUMNS: Column[] = [
  { title: "St", width: 3 },
  { title: "Type", width: 6 },
  { title: "Mod name", grow: 1 },
  { title: "ID", width: 11 },
  { title: "Workshop", width: 17 }, // "YYYY-MM-DD HH:MM" plus gap
  { title: "Synced", width: 17 },
]

const TYPE_SHORT: Record<ModType, string> = { both: "C+S", client: "Cli", server: "Srv", disabled: "Off" }
const TYPE_LABEL: Record<ModType, string> = { both: "Client+Server", client: "Client", server: "Server", disabled: "Disabled" }

/** Colour of a whole row, same rules as _mod_manager_draw_row_plain. */
export function rowColor(row: ModRow): string {
  if (row.type === "disabled") return theme.dim
  if (row.reason.includes("M") || row.reason.includes("D")) return theme.warn
  if (row.hasUpdate || row.warning || row.pending) return theme.warn
  return theme.text
}

/** Status column: x disabled, ! warning, + enabled (ASCII first). */
export function statusIcon(row: ModRow): Cell {
  if (row.type === "disabled") return { text: "x", color: theme.error }
  if (row.warning) return { text: "!", color: theme.warn }
  return { text: "+", color: theme.ok }
}

export function modCells(row: ModRow): Cell[] {
  const color = rowColor(row)
  const synced = syncText(row)
  const missing = synced.startsWith("MISSING")
  return [
    statusIcon(row),
    { text: TYPE_SHORT[row.type], color: row.type === "disabled" ? theme.error : color },
    { text: row.name, color },
    { text: row.id, color: theme.dim },
    { text: row.wsDate, color: row.hasUpdate ? theme.warn : color },
    { text: synced, color: missing ? theme.error : row.hasUpdate ? theme.warn : theme.dim },
  ]
}

export function ModManager(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const service = app.modService(inst)
  const [state, setState] = createSignal<ModListState>({ rows: [], dirty: false })
  const [selected, setSelected] = createSignal(0)
  const [loading, setLoading] = createSignal(true)
  const [busy, setBusy] = createSignal("")
  const [output, setOutput] = createSignal<string[]>([])

  const rows = () => state().rows
  const current = () => rows()[selected()]
  const status = () => statusLabel(app.store.statusOf(inst))
  const append = (line: string) => setOutput((lines) => [...lines, line].slice(-OUTPUT_LINES))

  async function reload(selectId?: string) {
    const next = await service.load()
    setState(next)
    const index = selectId ? next.rows.findIndex((r) => r.id === selectId) : -1
    setSelected((s) => (index >= 0 ? index : Math.max(0, Math.min(s, next.rows.length - 1))))
    setLoading(false)
  }

  /** Steam names for "Workshop <id>" rows, in the background. */
  async function lookupNames() {
    if (await service.refreshNames(rows()).catch(() => false)) await reload(current()?.id)
  }

  onMount(async () => {
    await reload()
    await lookupNames()
  })

  /** Runs one action at a time; the header shows its name meanwhile. */
  async function guarded(name: string, action: () => Promise<void>) {
    if (busy()) return
    setBusy(name)
    try {
      await action()
    } catch (err) {
      await overlay.alert(`${name} failed`, err instanceof Error ? err.message : String(err), "error")
    } finally {
      setBusy("")
    }
  }

  async function requireRunning(what: string): Promise<boolean> {
    if (isRunning(app.store.statusOf(inst))) return true
    await overlay.alert("Not running", `Container must be running to ${what}.`)
    return false
  }

  async function toggle(row: ModRow) {
    await service.toggle(row)
    await reload(row.id)
  }

  async function move(row: ModRow, direction: "up" | "down") {
    await service.move(row, direction)
    await reload(row.id)
  }

  async function add() {
    const id = await overlay.prompt("Add mod", "Steam Workshop ID of the mod:", {
      placeholder: "e.g. 1559212036",
      validate: (v) => (WORKSHOP_ID.test(v.trim()) ? null : "Digits only"),
    })
    if (!id) return
    const modId = id.trim()
    const listed = rows().find((r) => r.id === modId)
    if (listed) {
      await overlay.alert("Already listed", `Mod already in list: ${listed.name}`)
      return
    }
    // The classic details screen shows the Steam page and answers "add" with MOD_INFO_ADD.
    if ((await app.openLegacy("mod-info", inst, modId)) !== MOD_INFO_ADD) return
    if (await service.add(modId)) {
      await reload(modId)
      await lookupNames()
      await overlay.alert("Mod added", `Added mod ${current()?.name ?? modId} as [Client].`)
    }
  }

  async function remove(row: ModRow) {
    const blocker = service.blockerOf(row.id, rows())
    if (blocker) {
      await overlay.alert("Cannot remove", `Cannot remove '${row.name}': Required by '${blocker.name}'.`, "error")
      return
    }
    if (!(await overlay.confirm("Remove mod", `Remove ${row.name} (${row.id}) from the list?`, "Remove"))) return
    const linked = (await service.ceFiles(false)).some((f) => f.mod_id === row.id && f.status === "linked")
    if (linked) await app.openLegacy("ce-cleanup", inst, row.id)
    const keys = await service.remove(row.id)
    await reload()
    await overlay.alert("Mod removed", `Removed: ${row.name} (${keys} key${keys === 1 ? "" : "s"} deleted)`)
  }

  async function sync() {
    if (!(await requireRunning("sync"))) return
    setOutput([])
    const res = await service.sync(append)
    if (res.code !== 0) append(`sync exited with ${res.code}`)
    const updates = await service.checkUpdates(rows())
    if (updates === null) append("Steam not reachable, update check skipped.")
    await reload(current()?.id)
    const fresh = await service.ceFiles(true)
    if (fresh.length > 0 && (await overlay.confirm("New CE files",
      `${fresh.length} new CE file${fresh.length === 1 ? "" : "s"} found. Link them now? (classic)`, "Link"))) {
      await app.openLegacy("ce-link", inst)
    }
  }

  async function fix() {
    if (!(await requireRunning("fix mods"))) return
    setOutput([])
    const res = await service.fixMods(append)
    if (res.code !== 0) append(`fix exited with ${res.code}`)
    await reload(current()?.id)
  }

  async function info(row: ModRow) {
    await app.openLegacy("mod-info", inst, row.id)
    await reload(row.id)
  }

  async function back() {
    if (state().dirty && !(await overlay.confirm("Sync pending", "Sync is pending! Leave without syncing?", "Leave"))) return
    props.onBack()
  }

  function handleRowKey(name: string, row: ModRow): boolean {
    switch (name) {
      case "return": void guarded("toggle", () => toggle(row)); return true
      case "u": case "+": void guarded("move", () => move(row, "up")); return true
      case "d": case "-": void guarded("move", () => move(row, "down")); return true
      case "r": case "delete": void guarded("remove", () => remove(row)); return true
      case "space": case "i": void guarded("info", () => info(row)); return true
    }
    return false
  }

  useKeys((key) => {
    const count = rows().length
    if (key.name === "up" && count) return void setSelected((s) => (s - 1 + count) % count)
    if (key.name === "down" && count) return void setSelected((s) => (s + 1) % count)
    if (key.name === "escape" || key.name === "q") return void back()
    if (busy() || loading()) return
    const row = current()
    if (row && handleRowKey(key.name, row)) return
    if (key.name === "a") void guarded("add", add)
    if (key.name === "s") void guarded("sync", sync)
    if (key.name === "f") void guarded("fix", fix)
  })

  const enabledCount = () => rows().filter((r) => r.type !== "disabled").length
  return (
    <box flexDirection="column" flexGrow={1}>
      <Header title="Mod Manager" instance={inst.name} status={status()} needsSync={state().dirty} busy={busy() || undefined} />
      <box flexDirection="column" flexGrow={1} padding={1} gap={1}>
        <box border borderStyle="rounded" borderColor={theme.accent} flexShrink={1}
          title={` Mods: ${enabledCount()} enabled, ${rows().length} listed `}>
          <Table columns={COLUMNS} rows={rows().map(modCells)} selected={rows().length ? selected() : undefined} shrink
            emptyText={loading() ? "Loading..." : "No mods. Press a to add one."} />
        </box>
        <box flexDirection="row" height={1} flexShrink={0} paddingLeft={1} gap={2}>
          <Show when={current()} fallback={<text fg={theme.dim}>-</text>}>
            {(row) => (
              <text wrapMode="none" truncate>
                <span style={{ fg: theme.dim }}>{TYPE_LABEL[row().type]}</span>
                <Show when={row().warning}>
                  {(warning) => <span style={{ fg: theme.warn }}>{"  WARN: "}{warning()}</span>}
                </Show>
                <Show when={!row().warning && row().hasUpdate}>
                  <span style={{ fg: theme.warn }}>  Update available, press s to sync</span>
                </Show>
              </text>
            )}
          </Show>
        </box>
        <Show when={output().length > 0}>
          <box border borderStyle="rounded" borderColor={theme.border} title=" Output " height={10} flexShrink={0}>
            <scrollbox stickyScroll stickyStart="bottom" flexGrow={1} paddingLeft={1}>
              <For each={output()}>{(line) => <text fg={theme.text} wrapMode="none">{line}</text>}</For>
            </scrollbox>
          </box>
        </Show>
      </box>
      <KeyBar keys={[
        { key: "Enter", label: "type" },
        { key: "u/d", label: "move" },
        { key: "a", label: "add" },
        { key: "r", label: "remove" },
        { key: state().dirty ? "s!" : "s", label: "sync" },
        { key: "f", label: "fix" },
        { key: "Space", label: "info" },
        { key: "q", label: "back" },
      ]} />
    </box>
  )
}
