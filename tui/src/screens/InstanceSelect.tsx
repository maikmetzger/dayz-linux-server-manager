// First screen: all instances with their live container status. New
// instances, image rebuilds and deletion (the installer menu) happen here too.
import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { errorText } from "../app/errors"
import { InstanceAdmin } from "../domain/install"
import { ManagerUpdate, RESTART_EXIT_CODE } from "../domain/update"
import { LogView } from "../ui/LogView"
import { NewInstance } from "./NewInstance"
import { statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { Logo, LOGO_HEIGHT, LOGO_WIDTH } from "../ui/Logo"
import { Panel } from "../ui/Panel"
import { createMenuState, type MenuItem } from "../ui/Menu"
import { useScreenSize } from "../ui/size"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { statusColor, statusDot, theme } from "../ui/theme"

const LIST_WIDTH = 96 // columns of the instance panel on wide terminals
const LIST_ROWS_MIN = 6 // the logo goes away before the list gets shorter than this

const COLUMNS: Column[] = [
  { title: "", width: 2 },
  { title: "Instance", grow: 1 },
  { title: "Status", width: 14 },
  { title: "Ports", width: 14 },
  { title: "Network", width: 9 },
]

export function portsText(inst: Instance): string {
  if (!inst.port) return "-"
  return inst.queryPort ? `${inst.port}/${inst.queryPort}` : inst.port
}

export function InstanceSelect(props: { onOpen: (inst: Instance) => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const store = app.store

  const items = createMemo<MenuItem[]>(() => store.instances().map((inst) => ({ id: inst.name, label: inst.name })))
  const menu = createMenuState(items, (item) => {
    const inst = store.instances().find((i) => i.name === item.id)
    if (inst) props.onOpen(inst)
  })

  const rows = createMemo<Cell[][]>(() =>
    store.instances().map((inst) => {
      const label = statusLabel(store.statusOf(inst))
      const busy = store.busyOf(inst)
      return [
        { text: statusDot(label), color: statusColor(label) },
        { text: inst.name },
        { text: busy ? `${busy}...` : label, color: busy ? theme.warn : statusColor(label) },
        { text: portsText(inst), color: theme.dim },
        { text: inst.hostNetwork ? "host" : "bridge", color: theme.dim },
      ]
    }),
  )

  const admin = new InstanceAdmin(app.runner, app.paths.appDir, app.paths.serversRoot)
  const [creating, setCreating] = createSignal(false)
  /** Output of a rebuild or delete, shown instead of the list. */
  const [task, setTask] = createSignal<{ title: string; lines: string[]; running: boolean }>()
  const selectedInstance = () => store.instances()[menu.selected()]

  async function runTask(title: string, work: (onLine: (line: string) => void) => Promise<string | undefined>) {
    setTask({ title, lines: [], running: true })
    const onLine = (line: string) => setTask((t) => t && { ...t, lines: [...t.lines, line].slice(-400) })
    try {
      const failure = await work(onLine)
      if (failure) onLine(failure)
    } catch (error) {
      onLine(`Error: ${errorText(error)}`)
    }
    setTask((t) => t && { ...t, running: false })
    await store.refresh()
  }

  async function rebuild() {
    const inst = selectedInstance()
    if (!inst) return
    let recreate = false
    if (store.statusOf(inst).state === "running") {
      const pick = await overlay.choose("Rebuild server image",
        `${inst.name} is running. Put it on the new image now? That restarts the server.`, ["Rebuild and recreate now", "Only rebuild, use it on the next start"])
      if (pick === null) return
      recreate = pick === 0
    } else if (!(await overlay.confirm("Rebuild server image", `Rebuild the server image (run.sh and helpers) for ${inst.name}?`, "Rebuild", true))) return
    await runTask(`Rebuild image · ${inst.name}`, async (onLine) => {
      const res = await admin.rebuild(inst, recreate, onLine)
      return res.code === 0 ? "Done." : `Failed with code ${res.code}.`
    })
  }

  async function remove() {
    const inst = selectedInstance()
    if (!inst) return
    if (!(await overlay.confirm("Delete instance",
      `Delete ${inst.name}: the container and the folder with config, profile, saves, backups and the game files? This cannot be undone.`, "Delete"))) return
    const typed = await overlay.prompt("Delete instance", `Type ${inst.name} to confirm.`, {
      validate: (v) => (v === inst.name ? null : `Type ${inst.name} exactly.`),
    })
    if (typed !== inst.name) return
    await runTask(`Delete · ${inst.name}`, async (onLine) => {
      await admin.delete(inst, onLine)
      return `Deleted ${inst.name}.`
    })
  }

  /** Pulls the newest manager image; a new one restarts through the launcher. */
  async function updateManager() {
    if (!app.release) {
      await overlay.alert("Update manager",
        "This manager is built from a git checkout. Update it on the host with git pull, then ./dayz-manager build.")
      return
    }
    const update = new ManagerUpdate(app.runner, app.release)
    if (!(await overlay.confirm("Update manager", `Pull the newest manager (${update.image})? Servers keep running.`, "Update", true))) return
    let changed = false
    await runTask("Update manager", async (onLine) => {
      const res = await update.pull(onLine)
      changed = res.changed
      if (!res.ok) return "The pull failed. Check the network and try again."
      return changed ? "A new version is ready." : "The manager is up to date."
    })
    if (!changed) return
    if (await overlay.confirm("Update manager",
      "Restart the manager now to use the new version? Servers keep running; the server image is updated on the start.", "Restart", true)) {
      app.quit(RESTART_EXIT_CODE)
    }
  }

  useKeys((key) => {
    if (creating()) return
    const current = task()
    if (current) {
      if (!current.running && (key.name === "return" || key.name === "escape" || key.name === "q")) setTask(undefined)
      return
    }
    if (menu.handleKey(key)) return
    switch (key.name) {
      case "n": return void setCreating(true)
      case "b": return void rebuild()
      case "x": case "delete": return void remove()
      case "i": return void openInstaller()
      case "u": return void updateManager()
      case "r": return void store.refresh()
      case "q": case "escape": return app.quit()
      case "?": return void overlay.alert("Keys",
        "Up/Down select, Enter open an instance, n new instance, b rebuild the server image of the selected one, " +
        "x delete it, r reload the list, u update the manager, q quit. i opens the classic installer (containers without an instance folder). " +
        "The status updates by itself while the screen is open.")
    }
  })

  async function openInstaller() {
    await app.openLegacy("install")
    await store.refresh()
  }

  const dims = useScreenSize()
  const count = () => store.instances().length
  // the logo goes first when the terminal is short; the list always fits before it
  const showLogo = () => dims().width >= LOGO_WIDTH + 4 && dims().height >= LOGO_HEIGHT + count() + LIST_ROWS_MIN + 8
  const running = () => store.instances().filter((i) => statusLabel(store.statusOf(i)) === "RUNNING").length

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header title="Server Manager" />
      <Switch fallback={<>
      <box flexDirection="column" flexGrow={1} alignItems="center" paddingLeft={2} paddingRight={2}>
        <box flexGrow={1} minHeight={1} />
        <Show when={showLogo()}>
          <Logo />
          <box height={2} flexShrink={0} />
        </Show>
        <box flexDirection="column" width="100%" maxWidth={LIST_WIDTH} flexShrink={1} gap={1}>
          <Panel title="Instances" hint={store.loaded() ? `${running()} of ${count()} running` : ""} flexShrink={1}>
            <Table columns={COLUMNS} rows={rows()} selected={menu.selected()} shrink
              onSelect={menu.hover} onActivate={menu.click}
              emptyText={store.loaded() ? "No instances yet. Press n to create one." : "Loading..."} />
          </Panel>
          <Show when={store.dockerError()}>
            {(error) => <text fg={theme.error} wrapMode="word" flexShrink={0}>Docker is not reachable: {error()}</text>}
          </Show>
        </box>
        <box flexGrow={1} minHeight={1} />
      </box>
      <KeyBar keys={[
        { key: "enter", label: "open" },
        { key: "n", label: "new" },
        { key: "b", label: "rebuild" },
        { key: "x", label: "delete" },
        ...(app.release ? [{ key: "u", label: "update" }] : []),
        { key: "?", label: "help" },
        { key: "q", label: "quit" },
      ]} />
      </>}>
        <Match when={creating()}>
          <NewInstance onDone={(created) => {
            setCreating(false)
            const index = created ? store.instances().findIndex((i) => i.name === created) : -1
            if (index >= 0) menu.hover(index)
          }} />
        </Match>
        <Match when={task()} keyed>
          {(t) => (
            <box flexDirection="column" flexGrow={1}>
              <box flexDirection="column" flexGrow={1} padding={1}>
                <Panel title={t.title} hint={t.running ? "running..." : "done"} flexGrow={1} flexShrink={1}>
                  <LogView lines={task()?.lines ?? []} emptyText="Starting..." />
                </Panel>
              </box>
              <KeyBar keys={t.running ? [{ key: "…", label: "working" }] : [{ key: "enter", label: "back to the list" }]} />
            </box>
          )}
        </Match>
      </Switch>
    </box>
  )
}
