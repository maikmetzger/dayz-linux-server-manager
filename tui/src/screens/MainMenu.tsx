// Main menu of one instance. Start, stop and restart run here without
// blocking the screen; the other entries open the classic Bash screens.
// Tall terminals get dashboard cards (CPU, memory, uptime, mods) on the right.
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { isRunning, statusLabel, type ComposeAction } from "../domain/docker"
import type { Instance } from "../domain/instances"
import type { LegacyAction } from "../domain/legacy"
import { useApp, type InstanceDetails } from "../app/context"
import type { InstanceScreen } from "../app/App"
import { useRoomy } from "../ui/Edge"
import { useScreenSize } from "../ui/size"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { createMenuState, Menu, separator, type MenuItem } from "../ui/Menu"
import { Panel } from "../ui/Panel"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { SCROLLBAR, statusColor, statusDot, theme } from "../ui/theme"
import { portsText } from "./InstanceSelect"
import { createStatsFeed, ServerCards } from "./ServerCards"
import { errorText } from "../app/errors"

const MENU_WIDTH = 34 // columns: longest label plus tag
const SIDE_SPACE = 3 // columns: screen padding left and right, gap after the menu
const CLASSIC = "classic"

const COMPOSE_ACTIONS: ComposeAction[] = ["start", "stop", "restart"]
/** Entries with a native screen; every other id is a classic Bash screen. */
const NATIVE: InstanceScreen[] = ["mods", "logs", "control", "wipe", "console", "admin", "settings", "rcon-settings", "mod-configs", "loot"]

/** Menu entries; the ids of classic entries are the action keys of server-manager.sh. */
export function mainMenuItems(details: InstanceDetails | undefined): MenuItem[] {
  const classic = (id: LegacyAction, label: string, tag = CLASSIC, tagColor?: string): MenuItem =>
    ({ id, label, tag, tagColor })
  const mods = details?.mods
  const modTag = mods?.needsSync ? "sync needed" : mods?.updateCount ? `${mods.updateCount} updates` : CLASSIC
  return [
    { id: "start", label: "Start server" },
    { id: "stop", label: "Stop server" },
    { id: "restart", label: "Restart server" },
    separator("s1"),
    { id: "mods", label: "Mod Manager", tag: modTag === CLASSIC ? undefined : modTag, tagColor: theme.warn },
    classic("workshop", "Workshop"),
    { id: "wipe", label: "Wipe server data" },
    separator("s2"),
    { id: "loot", label: "Loot economy" },
    { id: "settings", label: "Server settings" },
    { id: "rcon-settings", label: "RCON settings" },
    { id: "control", label: "Server control" },
    { id: "mod-configs", label: "Mod configs" },
    { id: "admin", label: "Admin tools" },
    separator("s3"),
    { id: "console", label: "RCON console" },
    { id: "logs", label: "View logs" },
    { id: "shell", label: "Enter shell" },
    separator("s4"),
    { id: "update", label: "Update server" },
    separator("s5"),
    { id: "back", label: "Switch instance" },
  ]
}

function InfoRow(props: { label: string; value: string; color?: string }) {
  return (
    <text wrapMode="none" truncate>
      <span style={{ fg: theme.label }}>{props.label.toUpperCase().padEnd(9)}</span>
      <span style={{ fg: props.color ?? theme.text }}>{props.value}</span>
    </text>
  )
}

export function MainMenu(props: { instance: Instance; onBack: () => void; onOpen: (screen: InstanceScreen) => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const store = app.store
  const inst = props.instance
  const [details, setDetails] = createSignal<InstanceDetails>()

  const status = () => store.statusOf(inst)
  const label = () => statusLabel(status())
  const roomy = useRoomy()
  const size = useScreenSize()
  const samples = createStatsFeed(inst, () => isRunning(status()))
  const items = createMemo(() => mainMenuItems(details()))

  async function loadDetails() {
    try {
      setDetails(await app.loadDetails(inst))
    } catch (error) {
      // the menu works without mod counts and hostname
      overlay.toast("Could not read the server details", errorText(error), "error")
    }
  }
  onMount(() => void loadDetails())

  async function runCompose(action: ComposeAction) {
    if (action !== "start" && !isRunning(status())) {
      await overlay.alert("Not running", `${inst.name} is not running.`)
      return
    }
    if (store.busyOf(inst)) {
      await overlay.alert("Please wait", `${inst.name}: ${store.busyOf(inst)} is still running.`)
      return
    }
    const ok = await store.runAction(inst, action)
    if (!ok) {
      const tail = store.logOf(inst).slice(-6).join("\n")
      await overlay.alert(`${action} failed`, tail || "No output.", "error")
    }
  }

  /** Shell and update need the server running, like the Bash menu checks. */
  async function requireRunning(what: string): Promise<boolean> {
    if (isRunning(status())) return true
    await overlay.alert("Not running", `The server must be running to ${what}.`)
    return false
  }

  async function openShell() {
    if (!(await requireRunning("open a shell"))) return
    await app.openTerminal(app.docker.shellCommand(inst.container))
    await store.refreshStatuses()
  }

  async function updateServer() {
    if (!(await requireRunning("update it"))) return
    if (store.busyOf(inst)) return void overlay.alert("Please wait", `${inst.name}: ${store.busyOf(inst)} is still running.`)
    const ok = await store.runTask(inst, "update", (onLine) => app.docker.updateServer(inst.container, onLine))
    if (ok) overlay.toast("Server updated", "The game files are up to date.")
    else await overlay.alert("Update failed", store.logOf(inst).slice(-6).join("\n") || "No output.", "error")
  }

  async function openClassic(action: LegacyAction) {
    await app.openLegacy(action, inst)
    await Promise.all([loadDetails(), store.refreshStatuses()])
  }

  const menu = createMenuState(items, (item) => {
    if (item.id === "back") return props.onBack()
    if (NATIVE.includes(item.id as InstanceScreen)) return props.onOpen(item.id as InstanceScreen)
    if (COMPOSE_ACTIONS.includes(item.id as ComposeAction)) return void runCompose(item.id as ComposeAction)
    if (item.id === "shell") return void openShell()
    if (item.id === "update") return void updateServer()
    void openClassic(item.id as LegacyAction)
  })

  useKeys((key) => {
    if (menu.handleKey(key)) return
    if (key.name === "escape" || key.name === "backspace") props.onBack()
    if (key.name === "q") app.quit()
  })

  const mods = () => details()?.mods
  const network = () => `${inst.hostNetwork ? "host" : "bridge"} network`
  const modText = () => (mods() ? `${mods()!.enabled} enabled · ${mods()!.mods.length} listed` : "-")

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} status={label()} needsSync={mods()?.needsSync}
        updateCount={mods()?.updateCount} busy={store.busyOf(inst)} />
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Panel title="Actions" width={MENU_WIDTH} flexShrink={0}>
          <Menu state={menu} />
        </Panel>
        {/* the half row edges already leave a row between two panels */}
        <box flexDirection="column" flexGrow={1} gap={roomy() ? 0 : 1}>
          <Show when={roomy()}>
            <ServerCards status={status()} running={isRunning(status())} samples={samples()} mods={mods()}
              columns={size().width - MENU_WIDTH - SIDE_SPACE} />
          </Show>
          <Panel title="Server" hint={inst.name} flexShrink={0} gap={0}>
            <Show when={!roomy()}>
              <InfoRow label="Status" value={`${statusDot(label())} ${label()}`} color={statusColor(label())} />
            </Show>
            <InfoRow label="Docker" value={status().text || "no container yet"} />
            <InfoRow label="Name" value={details()?.hostname ?? "-"} />
            <InfoRow label="Ports" value={`${portsText(inst)}  ${network()}`} />
            <Show when={!roomy()}>
              <InfoRow label="Mods" value={modText()} color={mods()?.needsSync ? theme.warn : undefined} />
            </Show>
          </Panel>
          <Panel title="Output" hint={store.busyOf(inst) ? `${store.busyOf(inst)}...` : ""} flexGrow={1} flexShrink={1}>
            <scrollbox scrollbarOptions={SCROLLBAR} stickyScroll stickyStart="bottom" flexGrow={1}>
              <Show when={store.logOf(inst).length > 0}
                fallback={<text fg={theme.faint}>Output of start, stop, restart and update shows up here.</text>}>
                <For each={store.logOf(inst)}>{(line) => <text fg={theme.dim}>{line}</text>}</For>
              </Show>
            </scrollbox>
          </Panel>
        </box>
      </box>
      <KeyBar keys={[
        { key: "enter", label: "run" },
        { key: "esc", label: "instances" },
        { key: "q", label: "quit" },
      ]} />
    </box>
  )
}
