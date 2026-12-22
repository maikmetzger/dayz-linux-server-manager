// Loot economy of an instance. Port of types_selection_menu (lib/config.sh):
// the mission's economy files; types files open in the types editor, the
// others in nano after a backup. The Modular Loot dashboard (CustomCE links
// and merges) still runs in the Bash TUI.
import { createMemo, createResource, createSignal, Show } from "solid-js"
import { relative } from "node:path"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import { statusLabel } from "../domain/docker"
import { backupBeforeEdit } from "../domain/files"
import type { Instance } from "../domain/instances"
import { LootService, lootFiles, type LootFile } from "../domain/loot"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { createMenuState, Menu, separator, type MenuItem } from "../ui/Menu"
import { Panel } from "../ui/Panel"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"
import { TypesEditor } from "./TypesEditor"

const MODULAR = "modular"
const GROUP_TAGS: Record<LootFile["group"], string> = { types: "editor", core: "core", db: "db", config: "mission" }

export function Loot(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const loot = new LootService(app.python)
  const [editing, setEditing] = createSignal<string>()
  const [files] = createResource(() => lootFiles(inst.dir))

  const items = createMemo<MenuItem[]>(() => {
    const list: MenuItem[] = [{ id: MODULAR, label: "Modular loot (CustomCE)", tag: "classic", tagColor: theme.faint }]
    const found = files() ?? []
    found.forEach((file, i) => {
      const previous = found[i - 1]
      if (!previous || previous.group !== file.group) list.push(separator(`sep-${i}`))
      list.push({ id: String(i), label: file.label, tag: GROUP_TAGS[file.group], tagColor: theme.faint })
    })
    return list
  })
  const fileOf = (item: MenuItem | undefined) => (item && item.id !== MODULAR ? files()?.[Number(item.id)] : undefined)
  const menu = createMenuState(items, (item) => void open(item))

  async function open(item: MenuItem) {
    if (item.id === MODULAR) return void (await app.openLegacy("modular-loot", inst))
    const file = fileOf(item)
    if (!file) return
    try {
      if (await loot.isTypes(file.path)) return void setEditing(file.path)
      await backupBeforeEdit(file.path)
      await app.openTerminal(["nano", file.path])
    } catch (error) {
      await overlay.alert(`Cannot open ${file.label}`, errorText(error), "error")
    }
  }

  useKeys((key) => {
    if (editing()) return
    if (menu.handleKey(key)) return
    if (key.name === "escape" || key.name === "q" || key.name === "backspace") props.onBack()
  })

  const selectedFile = () => fileOf(items()[menu.selected()])

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Loot economy" status={statusLabel(app.store.statusOf(inst))} />
      <Show when={!editing()} fallback={
        <Show when={editing()} keyed>{(path) => <TypesEditor path={path} onBack={() => setEditing(undefined)} />}</Show>
      }>
        <box flexDirection="column" flexGrow={1} padding={1}>
          <Panel title="Economy files" hint={files.loading ? "searching..." : `${files()?.length ?? 0} files`} flexShrink={1}>
            <Menu state={menu} />
            <Show when={!files.loading && !files()?.length}>
              <text fg={theme.warn}>No economy files found. Is the server installed (data/serverfiles/mpmissions)?</text>
            </Show>
            <text fg={theme.dim} wrapMode="none" truncate>
              {selectedFile() ? relative(inst.dir, selectedFile()!.path) : "CustomCE links and merges of mod loot files (Bash screen)"}
            </text>
          </Panel>
        </box>
        <KeyBar keys={[{ key: "enter", label: "open" }, { key: "q", label: "back" }]} />
      </Show>
    </box>
  )
}
