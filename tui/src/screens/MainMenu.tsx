// Main menu of one instance. Start, stop and restart run here without
// blocking the screen; the other entries open the classic Bash screens.
import { createMemo, createSignal, For, onMount, Show } from "solid-js"
import { isRunning, statusLabel, type ComposeAction } from "../domain/docker"
import type { Instance } from "../domain/instances"
import type { LegacyAction } from "../domain/legacy"
import { useApp, type InstanceDetails } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { createMenuState, Menu, separator, type MenuItem } from "../ui/Menu"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { statusColor, theme } from "../ui/theme"
import { portsText } from "./InstanceSelect"

const MENU_WIDTH = 34 // columns: longest label plus tag
const CLASSIC = "classic"

const COMPOSE_ACTIONS: ComposeAction[] = ["start", "stop", "restart"]

/** Menu entries; the ids of classic entries are the action keys of server-manager.sh. */
export function mainMenuItems(details: InstanceDetails | undefined): MenuItem[] {
  const classic = (id: LegacyAction, label: string, tag = CLASSIC, tagColor?: string): MenuItem =>
    ({ id, label, tag, tagColor })
  const mods = details?.mods
  const modTag = mods?.needsSync ? "[SYNC NEEDED]" : mods?.updateCount ? `[${mods.updateCount} updates]` : CLASSIC
  return [
    { id: "start", label: "Start server" },
    { id: "stop", label: "Stop server" },
    { id: "restart", label: "Restart server" },
    separator("s1"),
    { id: "mods", label: "Mod Manager", tag: modTag === CLASSIC ? undefined : modTag, tagColor: theme.warn },
    classic("workshop", "Workshop"),
    classic("wipe", "Wipe server data"),
    separator("s2"),
    classic("loot", "Loot economy"),
    classic("settings", "Server settings"),
    classic("rcon-settings", "RCON settings"),
    classic("control", "Server control"),
    classic("mod-configs", "Mod configs"),
    classic("admin", "Admin tools"),
    separator("s3"),
    classic("console", "RCON console"),
    classic("logs", "View logs"),
    classic("shell", "Enter shell"),
    separator("s4"),
    classic("update", "Update server"),
    separator("s5"),
    { id: "back", label: "Switch instance" },
  ]
}

function InfoRow(props: { label: string; value: string; color?: string }) {
  return (
    <text>
      <span style={{ fg: theme.dim }}>{props.label.padEnd(10)}</span>
      <span style={{ fg: props.color ?? theme.text }}>{props.value}</span>
    </text>
  )
}

export function MainMenu(props: { instance: Instance; onBack: () => void; onOpenMods: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const store = app.store
  const inst = props.instance
  const [details, setDetails] = createSignal<InstanceDetails>()

  const status = () => store.statusOf(inst)
  const label = () => statusLabel(status())
  const items = createMemo(() => mainMenuItems(details()))

  async function loadDetails() {
    setDetails(await app.loadDetails(inst))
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

  async function openClassic(action: LegacyAction) {
    await app.openLegacy(action, inst)
    await Promise.all([loadDetails(), store.refreshStatuses()])
  }

  const menu = createMenuState(items, (item) => {
    if (item.id === "back") return props.onBack()
    if (item.id === "mods") return props.onOpenMods()
    if (COMPOSE_ACTIONS.includes(item.id as ComposeAction)) return void runCompose(item.id as ComposeAction)
    void openClassic(item.id as LegacyAction)
  })

  useKeys((key) => {
    if (menu.handleKey(key)) return
    if (key.name === "escape" || key.name === "backspace") props.onBack()
    if (key.name === "q") app.quit()
  })

  const mods = () => details()?.mods
  return (
    <box flexDirection="column" flexGrow={1}>
      <Header title="DayZ" instance={inst.name} status={label()} needsSync={mods()?.needsSync}
        updateCount={mods()?.updateCount} busy={store.busyOf(inst)} />
      <box flexDirection="row" flexGrow={1} padding={1} gap={2}>
        <box border borderStyle="rounded" borderColor={theme.accent} title=" Menu " width={MENU_WIDTH} flexShrink={0}>
          <Menu state={menu} />
        </box>
        <box flexDirection="column" flexGrow={1} gap={1}>
          <box border borderStyle="rounded" borderColor={theme.border} title=" Server " flexDirection="column"
            paddingLeft={1} paddingRight={1} flexShrink={0}>
            <InfoRow label="Status" value={label()} color={statusColor(label())} />
            <InfoRow label="Docker" value={status().text || "no container yet"} />
            <InfoRow label="Name" value={details()?.hostname ?? "-"} />
            <InfoRow label="Ports" value={`${portsText(inst)} (${inst.hostNetwork ? "host" : "bridge"} network)`} />
            <InfoRow label="Mods" value={mods() ? `${mods()!.enabled} enabled, ${mods()!.mods.length} listed` : "-"} />
          </box>
          <box border borderStyle="rounded" borderColor={theme.border} title=" Output " flexGrow={1}>
            <scrollbox stickyScroll stickyStart="bottom" flexGrow={1} paddingLeft={1}>
              <Show when={store.logOf(inst).length > 0}
                fallback={<text fg={theme.dim}>Output of start, stop and restart shows up here.</text>}>
                <For each={store.logOf(inst)}>{(line) => <text fg={theme.text}>{line}</text>}</For>
              </Show>
            </scrollbox>
          </box>
        </box>
      </box>
      <KeyBar keys={[
        { key: "Enter", label: "run" },
        { key: "Esc", label: "instances" },
        { key: "q", label: "quit" },
      ]} />
    </box>
  )
}
