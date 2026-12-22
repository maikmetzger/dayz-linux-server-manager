// Wiping persistence. Port of wipe_menu (server-manager.sh): four toggles,
// then one execute entry that refuses while the server runs and asks first.
import { createMemo, createSignal, onMount, Show } from "solid-js"
import { isRunning, statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { findStorageDir, wipe, WIPE_PARTS, type WipePart } from "../domain/wipe"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { createMenuState, Menu, separator, type MenuItem } from "../ui/Menu"
import { Panel } from "../ui/Panel"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const MENU_WIDTH = 46

export function wipeItems(chosen: Set<WipePart>): MenuItem[] {
  return [
    ...WIPE_PARTS.map(({ part, label, detail }) => ({
      id: part,
      label: `${chosen.has(part) ? "[x]" : "[ ]"} ${label}`,
      tag: detail,
      tagColor: chosen.has(part) ? theme.warn : undefined,
    })),
    separator("s1"),
    { id: "execute", label: "Execute selected wipe(s)", tag: chosen.size ? `${chosen.size} selected` : undefined, tagColor: theme.error },
    { id: "back", label: "Cancel / Back" },
  ]
}

export function Wipe(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const [storage, setStorage] = createSignal<string | null | undefined>(undefined)
  const [mission, setMission] = createSignal<string | null>(null)
  const [chosen, setChosen] = createSignal(new Set<WipePart>())
  const status = () => app.store.statusOf(inst)
  const items = createMemo(() => wipeItems(chosen()))

  onMount(async () => {
    const found = await findStorageDir(inst.dir)
    setMission(found.mission)
    setStorage(found.storage)
  })

  function toggle(part: WipePart) {
    const next = new Set(chosen())
    if (next.has(part)) next.delete(part)
    else next.add(part)
    setChosen(next)
  }

  async function execute() {
    const dir = storage()
    if (!dir) return
    const count = chosen().size
    if (!count) return overlay.alert("Nothing selected", "No items selected.", "error")
    if (isRunning(status())) {
      return overlay.alert("Safety warning",
        "Server is currently RUNNING. Please STOP it before wiping data to avoid database corruption.", "error")
    }
    const sure = await overlay.confirm("Wipe server data", `Wipe ${count} categor${count > 1 ? "ies" : "y"}? This cannot be undone!`, "Wipe")
    if (!sure) return
    try {
      const removed = await wipe(dir, chosen())
      setChosen(new Set<WipePart>())
      overlay.toast("Wipe complete", `Files have been reset (${removed.length} removed).`)
    } catch (error) {
      await overlay.alert("Wipe failed", (error as Error).message, "error")
    }
  }

  const menu = createMenuState(items, (item) => {
    if (item.id === "back") return props.onBack()
    if (!storage()) return
    if (item.id === "execute") return void execute()
    toggle(item.id as WipePart)
  })

  useKeys((key) => {
    if (key.name === "space") {
      const id = menu.current()?.id
      if (storage() && WIPE_PARTS.some((p) => p.part === id)) toggle(id as WipePart)
      return
    }
    if (menu.handleKey(key)) return
    if (key.name === "escape" || key.name === "q" || key.name === "backspace") props.onBack()
  })

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Wipe server data" status={statusLabel(status())} />
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Panel title="Select data to wipe" width={MENU_WIDTH} flexShrink={0}>
          <Menu state={menu} />
        </Panel>
        <box flexDirection="column" flexGrow={1} gap={1}>
          <Panel title="Storage" flexShrink={0}>
            <Show when={storage() !== undefined} fallback={<text fg={theme.faint}>Looking for storage_1...</text>}>
              <Show when={storage()} fallback={
                <text fg={theme.error} wrapMode="word">{mission()
                  ? `No storage_1 in ${mission()}: the server has not saved anything on this map yet.`
                  : "Could not find the mission folder (template in serverDZ.cfg)."}</text>}>
                {(dir) => <text fg={theme.text} wrapMode="char">{dir()}</text>}
              </Show>
            </Show>
          </Panel>
          <Panel title="Before you wipe" flexGrow={1} flexShrink={1} accent={theme.warn}>
            <text fg={theme.dim} wrapMode="word">Stop the server first: a running server keeps the database open and a wipe can corrupt it.</text>
            <text fg={theme.dim} wrapMode="word">Bases empty the whole persistence data folder, which already includes the loot state.</text>
            <Show when={isRunning(status())}>
              <text fg={theme.warn} wrapMode="word">The server is running right now.</text>
            </Show>
          </Panel>
        </box>
      </box>
      <KeyBar keys={[{ key: "space", label: "toggle" }, { key: "enter", label: "toggle / run" }, { key: "esc", label: "back" }]} />
    </box>
  )
}
