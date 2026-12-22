// Admin IDs and passwords. Port of passwords_menu and admin_tool_submenu
// (lib/admin_config.sh): the installed admin tool mods with their admin
// lists, the DayZ admin password and the RCON password.
import { createMemo, createSignal, onMount, Show } from "solid-js"
import {
  addToolAdmin, dayzAdminPassword, installedTools, isSteam64, rconPassword, removeToolAdmin, setDayzAdminPassword,
  setRconPassword, setVppPassword, toolAdmins, vppPassword, type AdminTool,
} from "../domain/admins"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { createMenuState, Menu, separator, type MenuItem } from "../ui/Menu"
import { Panel } from "../ui/Panel"
import { PASS, useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const MENU_WIDTH = 52
const VPP = "VPPAdminTools"

type Overview = { tools: { tool: AdminTool; admins: string[] }[]; dayz: boolean; rcon: boolean }
type ToolView = { tool: AdminTool; admins: string[]; names: Record<string, string>; vppSet: boolean }

const setTag = (isSet: boolean) => ({ tag: isSet ? "set" : "not set", tagColor: isSet ? theme.ok : theme.warn })

export function overviewItems(data: Overview | undefined): MenuItem[] {
  if (!data) return [{ id: "loading", label: "Loading...", disabled: true }]
  const tools: MenuItem[] = data.tools.map(({ tool, admins }) => ({
    id: `tool:${tool.name}`, label: tool.name, tag: `${admins.length} admin${admins.length === 1 ? "" : "s"}`,
    tagColor: admins.length ? theme.ok : theme.warn,
  }))
  return [
    ...tools,
    ...(tools.length ? [separator("s1")] : []),
    { id: "dayz", label: "DayZ admin password", ...setTag(data.dayz) },
    { id: "rcon", label: "RCON password", ...setTag(data.rcon) },
  ]
}

export function toolItems(view: ToolView): MenuItem[] {
  const admins: MenuItem[] = view.admins.length
    ? view.admins.map((id) => ({ id: `remove:${id}`, label: `Remove ${id}`, tag: view.names[id] ?? "...", tagColor: theme.dim }))
    : [{ id: "none", label: "No admins configured", disabled: true }]
  return [
    { id: "add", label: "Add admin Steam64 ID" },
    ...(view.tool.name === VPP ? [{ id: "vpp", label: "Set VPP password", ...setTag(view.vppSet) }] : []),
    separator("s1"),
    ...admins,
    separator("s2"),
    { id: "back", label: "Back" },
  ]
}

export function PasswordsPane(props: { instance: Instance; extraKeys: KeyHint[] }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const [overview, setOverview] = createSignal<Overview>()
  const [view, setView] = createSignal<ToolView>()

  async function loadOverview() {
    const tools = await installedTools(inst)
    setOverview({
      tools: await Promise.all(tools.map(async (tool) => ({ tool, admins: await toolAdmins(inst, tool) }))),
      dayz: !!(await dayzAdminPassword(inst)),
      rcon: !!(await rconPassword(inst)),
    })
  }

  async function openTool(tool: AdminTool) {
    const admins = await toolAdmins(inst, tool)
    const vppSet = tool.name === VPP && !!(await vppPassword(inst))
    setView({ tool, admins, names: view()?.tool === tool ? view()!.names : {}, vppSet })
    for (const id of admins) {
      void app.steamName(id).then((name) => {
        const current = view()
        if (current?.tool === tool) setView({ ...current, names: { ...current.names, [id]: name } })
      })
    }
  }
  onMount(() => void loadOverview())

  /** Runs a change, shows the error or the toast, reloads what is on screen. */
  async function change(title: string, done: string, step: () => Promise<void>) {
    try {
      await step()
      overlay.toast(title, done)
    } catch (err) {
      await overlay.alert(`${title} failed`, (err as Error).message, "error")
    }
    const current = view()
    if (current) await openTool(current.tool)
    await loadOverview()
  }

  async function askPassword(label: string): Promise<string | null> {
    const value = await overlay.prompt(`${label} password`, "Enter new password:", { secret: true })
    return value ? value : null
  }

  async function chooseOverview(item: MenuItem) {
    if (item.id.startsWith("tool:")) {
      const tool = overview()?.tools.find((t) => `tool:${t.tool.name}` === item.id)?.tool
      if (tool) await openTool(tool)
      return
    }
    const label = item.id === "dayz" ? "DayZ Admin" : "RCON"
    const password = await askPassword(label)
    if (!password) return
    await change(`${label} password`, `${label} password updated`, () =>
      item.id === "dayz" ? setDayzAdminPassword(app.python, inst, password) : setRconPassword(app.python, inst, password))
  }

  async function chooseTool(item: MenuItem) {
    const current = view()
    if (!current) return
    if (item.id === "back") return setView(undefined)
    if (item.id === "add") {
      const id = await overlay.prompt("Add admin", "Steam64 ID (17 digits):", {
        validate: (v) => (isSteam64(v) ? null : "17 digits starting with 7656119."),
      })
      if (id) await change("Admin added", `Added ${id} to ${current.tool.name}`, () => addToolAdmin(inst, current.tool, id))
      return
    }
    if (item.id === "vpp") {
      const password = await askPassword("VPP Admin")
      if (password) await change("VPP password", "VPP password updated", () => setVppPassword(inst, password))
      return
    }
    if (item.id.startsWith("remove:")) {
      const id = item.id.slice("remove:".length)
      const name = current.names[id] ?? id
      if (!(await overlay.confirm("Remove admin", `Remove admin '${name}' (${id}) from ${current.tool.name}?`, "Remove"))) return
      await change("Admin removed", `Removed ${name} from ${current.tool.name}`, () => removeToolAdmin(inst, current.tool, id))
    }
  }

  const overviewMenu = createMenuState(() => overviewItems(overview()), (item) => void chooseOverview(item))
  const toolMenu = createMenuState(createMemo(() => (view() ? toolItems(view()!) : [])), (item) => void chooseTool(item))

  useKeys((key) => {
    if (view()) {
      if (toolMenu.handleKey(key)) return
      if (key.name === "escape" || key.name === "backspace") return setView(undefined)
      return PASS
    }
    if (overviewMenu.handleKey(key)) return
    return PASS
  })

  const about = () => {
    const current = view()
    if (current) return `${current.tool.name} admins are Steam64 IDs in ${current.tool.path} (profile folder). Changes apply after a server restart.`
    if (!overview()?.tools.length) return "No admin tool mod (VPPAdminTools, Community Online Tools, ZomBerry, DayZ Expansion) is enabled in mods.txt. The DayZ admin password (serverDZ.cfg) and the RCON password (BEServer_x64.cfg) are always here."
    return "Admin tool mods found in mods.txt, with the number of admins each one knows. Passwords are typed hidden and written straight into the config files."
  }

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Show when={view()} fallback={
          <Panel title="Admin IDs & passwords" width={MENU_WIDTH} flexShrink={0}>
            <Menu state={overviewMenu} />
          </Panel>}>
          {(current) => (
            <Panel title={current().tool.name} hint="admin management" width={MENU_WIDTH} flexShrink={0}>
              <Menu state={toolMenu} />
            </Panel>
          )}
        </Show>
        <Panel title="About" flexGrow={1} flexShrink={1}>
          <text fg={theme.dim} wrapMode="word">{about()}</text>
        </Panel>
      </box>
      <KeyBar keys={[{ key: "enter", label: "open" }, ...(view() ? [{ key: "esc", label: "tools" }] : []), ...props.extraKeys]} />
    </box>
  )
}
