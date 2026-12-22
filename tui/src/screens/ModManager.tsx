// Mod Manager of one instance: load order, client/server type, add, remove,
// sync into the container. Port of mod_manager in server-manager.sh; mod
// details are ModDetails, new CE files after a sync the CeLink checklist.
import { createSignal, For, Match, onMount, Show, Switch } from "solid-js"
import { isRunning, statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import type { ModType } from "../domain/mods"
import { syncText, type ModListState, type ModRow } from "../domain/modservice"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { SCROLLBAR, theme } from "../ui/theme"
import { CeService, type CeFile } from "../domain/ce"
import { CeLink, cleanupModCeFiles } from "./CeLink"
import { ModDetails } from "./ModDetails"

const OUTPUT_LINES = 200 // kept lines of sync output, older ones scroll away
const WORKSHOP_ID = /^\d+$/
const OUTPUT_HEIGHT = 10 // rows of the output panel: padding, title, gap and 6 lines

const COLUMNS: Column[] = [
  { title: "", width: 2 },
  { title: "Type", width: 8 },
  { title: "Mod name", grow: 1 },
  { title: "ID", width: 11 },
  { title: "Workshop", width: 17 }, // "YYYY-MM-DD HH:MM" plus gap
  { title: "Synced", width: 17 },
]

const TYPE_SHORT: Record<ModType, string> = { both: "both", client: "client", server: "server", disabled: "off" }
const TYPE_LABEL: Record<ModType, string> = { both: "Client + Server", client: "Client", server: "Server", disabled: "Disabled" }
const TYPE_COLOR: Record<ModType, string> = { both: theme.text, client: theme.client, server: theme.server, disabled: theme.faint }

/** Colour of the name, same rules as _mod_manager_draw_row_plain. */
export function rowColor(row: ModRow): string {
  if (row.type === "disabled") return theme.faint
  if (row.reason.includes("M") || row.reason.includes("D")) return theme.warn
  if (row.hasUpdate || row.warning || row.pending) return theme.warn
  return theme.text
}

/** Status column: hollow dot disabled, yellow dot warning, green dot enabled. */
export function statusIcon(row: ModRow): Cell {
  if (row.type === "disabled") return { text: "○", color: theme.faint }
  if (row.warning) return { text: "●", color: theme.warn }
  return { text: "●", color: theme.ok }
}

export function modCells(row: ModRow): Cell[] {
  const synced = syncText(row)
  const missing = synced.startsWith("MISSING")
  const off = row.type === "disabled"
  return [
    statusIcon(row),
    { text: TYPE_SHORT[row.type], color: TYPE_COLOR[row.type] },
    { text: row.name, color: rowColor(row) },
    { text: row.id, color: off ? theme.faint : theme.dim },
    { text: row.wsDate, color: row.hasUpdate ? theme.warn : off ? theme.faint : theme.dim },
    { text: synced, color: missing ? theme.error : row.hasUpdate ? theme.warn : off ? theme.faint : theme.dim },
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
  /** Steam details shown instead of the list; adding: Enter there adds the mod. */
  const [details, setDetails] = createSignal<{ id: string; adding: boolean }>()
  /** New CE files after a sync, shown as a checklist instead of the list. */
  const [ceLink, setCeLink] = createSignal<CeFile[]>()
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
    // the details show the Steam page first; Enter there adds the mod
    setDetails({ id: modId, adding: true })
  }

  async function addListed(modId: string) {
    setDetails(undefined)
    if (await service.add(modId)) {
      await reload(modId)
      await lookupNames()
      overlay.toast("Mod added", `Added mod ${current()?.name ?? modId} as [Client].`)
    }
  }

  async function remove(row: ModRow) {
    const blocker = service.blockerOf(row.id, rows())
    if (blocker) {
      await overlay.alert("Cannot remove", `Cannot remove '${row.name}': Required by '${blocker.name}'.`, "error")
      return
    }
    if (!(await overlay.confirm("Remove mod", `Remove ${row.name} (${row.id}) from the list?`, "Remove"))) return
    const cleanup = await cleanupModCeFiles(new CeService(app.python, inst.dir), await service.ceFiles(false), row.id,
      (title, message, yes, defaultYes) => overlay.confirm(title, message, yes, defaultYes))
    if (cleanup.failed.length) await overlay.alert("CE files left active", cleanup.failed.join("\n"), "error")
    const keys = await service.remove(row.id)
    await reload()
    overlay.toast("Mod removed", `Removed: ${row.name} (${keys} key${keys === 1 ? "" : "s"} deleted)`)
  }

  async function sync() {
    if (!(await requireRunning("sync"))) return
    setOutput([])
    const res = await service.sync(append)
    if (res.code !== 0) append(`sync exited with ${res.code}`)
    const updates = await service.checkUpdates(rows())
    if (updates === null) append("Steam not reachable, update check skipped.")
    await reload(current()?.id)
    if (res.code === 0) overlay.toast("Sync done", updates ? `${updates} mod update${updates > 1 ? "s" : ""} available.` : "Mods are in the server.")
    else await overlay.alert("Sync failed",
      "The mod sync failed (wrong Steam login or a mod that could not be downloaded, see the output). [SYNC NEEDED] stays until a sync succeeds.", "error")
    const fresh = await service.ceFiles(true)
    if (fresh.length > 0 && (await overlay.confirm("New CE files",
      `${fresh.length} new CE file${fresh.length === 1 ? "" : "s"} found. Choose which to link now?`, "Choose", true))) {
      setCeLink(fresh)
    }
  }

  async function fix() {
    if (!(await requireRunning("fix mods"))) return
    setOutput([])
    const res = await service.fixMods(append)
    if (res.code !== 0) append(`fix exited with ${res.code}`)
    await reload(current()?.id)
  }

  function info(row: ModRow) {
    setDetails({ id: row.id, adding: false })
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
      case "space": case "i": info(row); return true
    }
    return false
  }

  useKeys((key) => {
    if (details() || ceLink()) return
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
  const list = () => (
    <>
      <box flexDirection="column" flexGrow={1} padding={1} gap={1}>
        <Panel title="Mods" hint={`${enabledCount()} enabled · ${rows().length} listed`} flexShrink={1}>
          <Table columns={COLUMNS} rows={rows().map(modCells)} selected={rows().length ? selected() : undefined} shrink
            onSelect={setSelected}
            emptyText={loading() ? "Loading..." : "No mods. Press a to add one."} />
        </Panel>
        <box flexDirection="row" height={1} flexShrink={0} paddingLeft={2}>
          <Show when={current()}>
            {(row) => (
              <text wrapMode="none" truncate>
                <span style={{ fg: TYPE_COLOR[row().type] }}>{TYPE_LABEL[row().type]}</span>
                <span style={{ fg: theme.faint }}>{`  ·  ${row().id}`}</span>
                <Show when={row().warning}>
                  {(warning) => <span style={{ fg: theme.warn }}>{"  ·  ▲ "}{warning()}</span>}
                </Show>
                <Show when={!row().warning && row().hasUpdate}>
                  <span style={{ fg: theme.warn }}>{"  ·  update available, press s to sync"}</span>
                </Show>
              </text>
            )}
          </Show>
        </box>
        <Show when={output().length > 0}>
          <Panel title="Output" hint={busy() ? `${busy()}...` : "done"} height={OUTPUT_HEIGHT} flexShrink={0} gap={1}>
            <scrollbox scrollbarOptions={SCROLLBAR} stickyScroll stickyStart="bottom" flexGrow={1}>
              <For each={output()}>{(line) => <text fg={theme.dim} wrapMode="none">{line}</text>}</For>
            </scrollbox>
          </Panel>
        </Show>
        <box flexGrow={1} />
      </box>
      <KeyBar keys={[
        { key: "enter", label: "type" },
        { key: "u/d", label: "move" },
        { key: "a", label: "add" },
        { key: "r", label: "remove" },
        { key: "s", label: state().dirty ? "sync now" : "sync", color: state().dirty ? theme.warn : undefined },
        { key: "f", label: "fix" },
        { key: "space", label: "info" },
        { key: "q", label: "back" },
      ]} />
    </>
  )
  return (
    <box flexDirection="column" flexGrow={1}>
      <Header title="Mod Manager" instance={inst.name} status={status()} needsSync={state().dirty} busy={busy() || undefined} />
      <Switch fallback={list()}>
        <Match when={details()} keyed>
          {(shown) => {
            const listed = rows().find((r) => r.id === shown.id)
            return (
              <ModDetails id={shown.id} listedAs={listed ? TYPE_LABEL[listed.type] : undefined}
                onAdd={shown.adding ? () => void guarded("add", () => addListed(shown.id)) : undefined}
                onBack={() => setDetails(undefined)} />
            )
          }}
        </Match>
        <Match when={ceLink()} keyed>
          {(files) => <CeLink instance={inst} files={files} onDone={() => setCeLink(undefined)} />}
        </Match>
      </Switch>
    </box>
  )
}
