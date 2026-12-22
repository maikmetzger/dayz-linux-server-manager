// Loot economy of an instance. Port of types_selection_menu (lib/config.sh):
// the mission's economy files; types files open in the types editor, the
// others in nano after a backup. Modular loot (CustomCE links and merges of
// mod files) is ModularLoot.
import { createMemo, createResource, createSignal, Match, Show, Switch } from "solid-js"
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
import { ModularLoot } from "./ModularLoot"
import { TypesEditor } from "./TypesEditor"

const MODULAR = "modular"
const GROUP_TAGS: Record<LootFile["group"], string> = { types: "editor", core: "core", db: "db", config: "mission" }

export function Loot(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const loot = new LootService(app.python)
  const [editing, setEditing] = createSignal<string>()
  const [modular, setModular] = createSignal(false)
  const [files] = createResource(() => lootFiles(inst.dir))

  const items = createMemo<MenuItem[]>(() => {
    const list: MenuItem[] = [{ id: MODULAR, label: "Modular loot (CustomCE)", tag: "mods", tagColor: theme.faint }]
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
    if (item.id === MODULAR) return void setModular(true)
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
    if (editing() || modular()) return
    if (menu.handleKey(key)) return
    if (key.name === "escape" || key.name === "q" || key.name === "backspace") props.onBack()
  })

  const selectedFile = () => fileOf(items()[menu.selected()])

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Loot economy" status={statusLabel(app.store.statusOf(inst))} />
      <Switch>
        <Match when={editing()} keyed>{(path) => <TypesEditor path={path} onBack={() => setEditing(undefined)} />}</Match>
        <Match when={modular()}><ModularLoot instance={inst} onBack={() => setModular(false)} /></Match>
        <Match when={true}>
        <box flexDirection="column" flexGrow={1} padding={1}>
          <Panel title="Economy files" hint={files.loading ? "searching..." : `${files()?.length ?? 0} files`} flexShrink={1}>
            <Menu state={menu} />
            <Show when={!files.loading && !files()?.length}>
              <text fg={theme.warn}>No economy files found. Is the server installed (data/serverfiles/mpmissions)?</text>
            </Show>
            <text fg={theme.dim} wrapMode="none" truncate>
              {selectedFile() ? relative(inst.dir, selectedFile()!.path) : "Link, merge or ignore the loot and event files of the enabled mods"}
            </text>
          </Panel>
        </box>
        <KeyBar keys={[{ key: "enter", label: "open" }, { key: "q", label: "back" }]} />
        </Match>
      </Switch>
    </box>
  )
}
