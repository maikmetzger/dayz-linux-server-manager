// Settings editor for serverDZ.cfg (categories) and BEServer_x64.cfg (one
// table):
// KEY | VALUE | DEFAULT | DESCRIPTION, Enter edits the selected key, passwords
// are masked and typed hidden. Values are checked before they are written;
// the first write keeps the file as .bak. The RCON table starts with the access
// row: manager only, or open for external tools.
import { createMemo, createResource, createSignal, Show } from "solid-js"
import { statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { checkValue, displayValue, isSecretKey, ruleHint, SettingsService } from "../domain/settings"
import { BESERVER, RCON_ACCESS, type SettingsFile } from "../domain/settingsFields"
import { InstanceAdmin } from "../domain/install"
import { isRconExternal } from "../domain/rcon"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { createMenuState, Menu, type MenuItem } from "../ui/Menu"
import { Panel } from "../ui/Panel"
import { Table, type Cell } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { useScreenSize } from "../ui/size"
import { theme } from "../ui/theme"

const CATEGORY_WIDTH = 24
const WIDE = 150 // below this the description only shows under the table, the columns need the room
const BASE_COLUMNS = [
  { title: "KEY", width: 34 },
  { title: "VALUE", grow: 1 },
  { title: "DEFAULT", width: 16 },
]
const DESCRIPTION = { title: "DESCRIPTION", grow: 2 }

type Focus = "categories" | "table"

/** One table row; missing values are yellow, empty ones dim. */
export function settingsRow(file: SettingsFile, key: string, values: Record<string, string>): Cell[] {
  const value = values[key]
  const color = value === undefined ? theme.warn : value === "" ? theme.dim : undefined
  return [
    { text: key },
    { text: displayValue(key, value), color },
    { text: file.defaults[key] ?? "", color: theme.dim },
    { text: file.memos[key] ?? "", color: theme.dim },
  ]
}

export function Settings(props: { instance: Instance; file: SettingsFile; title: string; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const file = props.file
  const service = new SettingsService(app.python, inst.dir)
  const admin = new InstanceAdmin(app.runner, app.paths.appDir, app.paths.serversRoot)
  const rconExternal = () => isRconExternal(values()?.RConIP)
  const single = file.categories.length === 1
  const [focus, setFocus] = createSignal<Focus>(single ? "table" : "categories")
  const [row, setRow] = createSignal(0)

  const [values, { refetch }] = createResource(async () => {
    if (!(await service.exists(file))) return null
    try {
      const read = await service.read(file)
      return file === BESERVER ? { ...read, [RCON_ACCESS]: isRconExternal(read.RConIP) ? "external tools" : "manager only" } : read
    } catch (error) {
      await overlay.alert("Cannot read the settings", errorText(error), "error")
      return null
    }
  })

  const categoryItems = createMemo<MenuItem[]>(() => file.categories.map((c) => ({ id: c.id, label: c.label, tag: String(c.keys.length) })))
  const menu = createMenuState(categoryItems, () => {
    setRow(0)
    setFocus("table")
  })
  const category = () => file.categories[single ? 0 : menu.selected()] ?? file.categories[0]!
  const keys = () => category().keys
  const size = useScreenSize()
  const wide = () => size().width >= WIDE
  const columns = () => (wide() ? [...BASE_COLUMNS, DESCRIPTION] : BASE_COLUMNS)
  const rows = createMemo(() => keys().map((key) => {
    const cells = settingsRow(file, key, values() ?? {})
    return wide() ? cells : cells.slice(0, BASE_COLUMNS.length)
  }))
  const currentKey = () => keys()[row()]

  async function edit(key: string | undefined) {
    if (!key || !values()) return
    if (key === RCON_ACCESS) return switchRconAccess()
    const current = values()![key] ?? ""
    const value = await overlay.prompt(`Edit ${key}`, `${file.memos[key] ?? key} ${ruleHint(file.rules[key])}`.trim(), {
      initial: isSecretKey(key) ? "" : current,
      secret: isSecretKey(key),
      validate: (v) => checkValue(file, key, v),
    })
    if (value === null || value === current) return
    try {
      await service.write(file, key, value)
      // bridge mode publishes the port in the compose file: follow a new one
      if (key === "RConPort" && !inst.hostNetwork && rconExternal()) await admin.setRconAccess(inst, true)
      overlay.toast("Saved", `${key} = ${displayValue(key, value)} (applies after a restart)`)
    } catch (error) {
      await overlay.alert("Could not save", errorText(error), "error")
    }
    await refetch()
  }

  async function switchRconAccess() {
    const open = !rconExternal()
    const ok = open
      ? await overlay.confirm("Open RCON for external tools",
        `Tools like BattleMetrics or CFTools can then connect to ${inst.name}, and so can anyone who has the RCON password. Use a long one.`, "Open")
      : await overlay.confirm("Close RCON", `Only this manager can use RCON of ${inst.name} then. External tools lose their connection.`, "Close", true)
    if (!ok) return
    try {
      await admin.setRconAccess(inst, open)
      overlay.toast("Saved", open
        ? `Restart the server, then open the port: dayz-manager ufw ${inst.name} (Windows: firewall)`
        : "RCON is for the manager only after a restart")
    } catch (error) {
      await overlay.alert("Could not switch RCON access", errorText(error), "error")
    }
    await refetch()
  }

  function leaveTable() {
    if (single) return props.onBack()
    setFocus("categories")
  }

  useKeys((key) => {
    if (focus() === "categories") {
      if (key.name === "right" || key.name === "tab") return void setFocus("table")
      if (menu.handleKey(key)) return
      if (key.name === "escape" || key.name === "q" || key.name === "backspace") props.onBack()
      return
    }
    const count = keys().length
    switch (key.name) {
      case "up": case "k": return void (count && setRow((r) => (r - 1 + count) % count))
      case "down": case "j": return void (count && setRow((r) => (r + 1) % count))
      case "home": return void setRow(0)
      case "end": return void setRow(Math.max(0, count - 1))
      case "return": case "e": return void edit(currentKey())
      case "r": return void refetch()
      case "left": case "escape": case "backspace": return leaveTable()
      case "tab": return void (single || setFocus("categories"))
      case "q": return props.onBack()
    }
  })

  const hints = (): KeyHint[] => focus() === "categories"
    ? [{ key: "enter", label: "open" }, { key: "→", label: "table" }, { key: "esc", label: "back" }]
    : single
      ? [{ key: "enter", label: "edit" }, { key: "r", label: "reload" }, { key: "esc", label: "back" }]
      : [{ key: "enter", label: "edit" }, { key: "r", label: "reload" }, { key: "←", label: "categories" }, { key: "q", label: "back" }]

  const table = () => (
    <Panel title={single ? file.file : category().label} hint={single ? undefined : file.file} flexGrow={1} flexShrink={1}
      accent={focus() === "table" ? theme.accent : theme.faint}>
      <Show when={values() !== undefined} fallback={<text fg={theme.faint}>Reading {file.file}...</text>}>
        <Show when={values()} fallback={<text fg={theme.error}>Config not found: {service.path(file)}</text>}>
          <Table columns={columns()} rows={rows()} selected={focus() === "table" ? row() : undefined} shrink
            onSelect={(i) => { setFocus("table"); setRow(i) }}
            onActivate={(i) => { setRow(i); void edit(keys()[i]) }} />
          <box flexGrow={1} />
          <Show when={currentKey()}>
            {(key) => (
              <text fg={theme.dim} wrapMode="word">
                <span style={{ fg: theme.label }}>{key()} </span>{file.memos[key()] ?? ""} {ruleHint(file.rules[key()])}
              </text>
            )}
          </Show>
        </Show>
      </Show>
    </Panel>
  )

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title={props.title} status={statusLabel(app.store.statusOf(inst))} />
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Show when={!single}>
          <Panel title="Categories" width={CATEGORY_WIDTH} flexShrink={0}
            accent={focus() === "categories" ? theme.accent : theme.faint}>
            <Menu state={menu} />
          </Panel>
        </Show>
        {table()}
      </box>
      <KeyBar keys={hints()} />
    </box>
  )
}
