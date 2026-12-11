// First screen: all instances with their live container status.
import { createMemo, Show } from "solid-js"
import { useTerminalDimensions } from "@opentui/solid"
import { statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { KeyBar } from "../ui/KeyBar"
import { Logo, LOGO_HEIGHT, LOGO_WIDTH } from "../ui/Logo"
import { Panel } from "../ui/Panel"
import { createMenuState, type MenuItem } from "../ui/Menu"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { statusColor, statusDot, theme } from "../ui/theme"

const LIST_WIDTH = 96 // columns of the instance panel on wide terminals
const LIST_ROWS_MIN = 6 // the logo goes away before the list gets shorter than this
const EXTRAS_HEIGHT = 18 // rows the panel frame, key hints, tip and footer take besides the instance rows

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

  async function openInstaller() {
    await app.openLegacy("install")
    await store.refresh()
  }

  useKeys((key) => {
    if (menu.handleKey(key)) return
    switch (key.name) {
      case "i": return void openInstaller()
      case "r": return void store.refresh()
      case "q": case "escape": return app.quit()
      case "?": return void overlay.alert("Keys",
        "Up/Down select, Enter open an instance, i install or manage instances (classic screen), " +
        "r reload the list, q quit. The status updates by itself while the screen is open.")
    }
  })

  const dims = useTerminalDimensions()
  const showLogo = () => dims().width >= LOGO_WIDTH + 4 && dims().height >= LOGO_HEIGHT + store.instances().length + LIST_ROWS_MIN + 8
  const count = () => store.instances().length
  // tip and footer only when the list still fits completely; the list comes first
  const roomy = () => dims().height >= count() + EXTRAS_HEIGHT
  const running = () => store.instances().filter((i) => statusLabel(store.statusOf(i)) === "RUNNING").length

  return (
    <box flexDirection="column" flexGrow={1} alignItems="center" paddingLeft={2} paddingRight={2}>
      <box flexGrow={1} minHeight={1} />
      <Show when={showLogo()}>
        <Logo />
        <box height={2} flexShrink={0} />
      </Show>
      <box flexDirection="column" width="100%" maxWidth={LIST_WIDTH} flexShrink={1} gap={1}>
        <Panel title="Instances" hint={store.loaded() ? `${running()} of ${count()} running` : ""} accent={theme.accent} flexShrink={1}>
          <Table columns={COLUMNS} rows={rows()} selected={menu.selected()} shrink
            emptyText={store.loaded() ? "No instances yet. Press i to create one." : "Loading..."} />
        </Panel>
        <box flexDirection="row" flexShrink={0}>
          <box flexGrow={1} />
          <KeyBar inset keys={[
            { key: "enter", label: "open" },
            { key: "i", label: "install/manage" },
            { key: "r", label: "reload" },
            { key: "?", label: "help" },
            { key: "q", label: "quit" },
          ]} />
        </box>
        <Show when={store.dockerError()} fallback={
          <Show when={roomy()}>
            <text wrapMode="word" flexShrink={0}>
              <span style={{ fg: theme.warn }}>● Tip </span>
              <span style={{ fg: theme.dim }}>The status updates live from Docker; servers keep running after you quit.</span>
            </text>
          </Show>
        }>
          {(error) => <text fg={theme.error} wrapMode="word" flexShrink={0}>● Docker is not reachable: {error()}</text>}
        </Show>
      </box>
      <box flexGrow={1} minHeight={1} />
      <Show when={roomy()}>
        <box flexDirection="row" width="100%" height={1} flexShrink={0} marginBottom={1}>
          <box flexGrow={1} />
          <text fg={theme.faint} wrapMode="none">new UI preview</text>
        </box>
      </Show>
    </box>
  )
}
