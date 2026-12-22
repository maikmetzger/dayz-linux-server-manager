// New instance: one form that is checked while it is filled in, then
// install-dayz-docker.sh runs with its output streamed below.
import { createMemo, createSignal, Show } from "solid-js"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import { checkField, checkForm, defaultForm, FORM_FIELDS, InstanceAdmin, type InstallField, type InstallForm } from "../domain/install"
import { KeyBar } from "../ui/KeyBar"
import { LogView } from "../ui/LogView"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const COLUMNS: Column[] = [
  { title: "SETTING", width: 21 },
  { title: "VALUE", width: 26 },
  { title: "", grow: 1 },
]

const LABELS: Record<InstallField, string> = {
  name: "Name", hostNetwork: "Network", port: "Game ports", queryPort: "Query port",
  steamUser: "Steam user", steamPass: "Steam password", adminPass: "Admin password",
  rconPass: "RCON password", rconExternal: "RCON access", start: "Start after install",
}

/** Value column of switches that are not a plain yes/no: [on, off]. */
const BOOLEAN_TEXT: Partial<Record<InstallField, [string, string]>> = {
  hostNetwork: ["host (recommended)", "bridge"],
  rconExternal: ["external tools", "manager only"],
}

const SECRET: InstallField[] = ["steamPass", "adminPass", "rconPass"]
const OUTPUT_LINES = 400 // kept lines of installer output

/** Value column of one field; passwords as dots unless shown. */
export function fieldText(form: InstallForm, field: InstallField, show: boolean): string {
  const value = form[field]
  if (typeof value === "boolean") return BOOLEAN_TEXT[field]?.[value ? 0 : 1] ?? (value ? "yes" : "no")
  if (field === "port" && /^\d+$/.test(value)) return `${value}-${Number(value) + 3} udp`
  if (SECRET.includes(field) && !show) return value ? "•".repeat(Math.min(value.length, 20)) : ""
  return value
}

export function NewInstance(props: { onDone: (created?: string) => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const admin = new InstanceAdmin(app.runner, app.paths.appDir, app.paths.serversRoot)
  const instances = () => app.store.instances()
  const initial = defaultForm(instances())
  const [form, setForm] = createSignal<InstallForm>(initial)
  const [row, setRow] = createSignal(0)
  const [show, setShow] = createSignal(false)
  const [phase, setPhase] = createSignal<"form" | "running" | "done" | "failed">("form")
  const [output, setOutput] = createSignal<string[]>([])

  const problems = createMemo(() => checkForm(form(), instances()))
  const field = () => FORM_FIELDS[row()]!
  /** Passwords still at the random default are shown once at the end. */
  const generated = () => (["adminPass", "rconPass"] as const).filter((f) => form()[f] === initial[f])

  const rows = createMemo<Cell[][]>(() => FORM_FIELDS.map((f) => {
    const problem = problems()[f]
    const empty = typeof form()[f] === "string" && !form()[f]
    const note = problem ? { text: empty ? "required" : problem, color: empty ? theme.faint : theme.error }
      : generated().includes(f as "adminPass") ? { text: "random, shown after the install", color: theme.faint }
      : f === "rconExternal" ? { text: form().rconExternal ? "port open for BattleMetrics, CFTools, ..." : "Enter opens it for BattleMetrics, CFTools, ...", color: theme.faint }
      : { text: "" }
    return [{ text: LABELS[f], color: theme.dim }, { text: fieldText(form(), f, show()) }, note]
  }))

  async function edit(f: InstallField) {
    const current = form()[f]
    if (typeof current === "boolean") return void setForm({ ...form(), [f]: !current })
    const secret = SECRET.includes(f)
    const value = await overlay.prompt(LABELS[f], secret && current ? "Enter keeps the current value." : `New ${LABELS[f].toLowerCase()}:`, {
      initial: secret ? "" : current,
      secret,
      validate: (v) => (secret && !v && current ? null : checkField({ ...form(), [f]: v.trim() || v }, f, instances()) ?? null),
    })
    if (value === null || (secret && !value)) return
    setForm({ ...form(), [f]: f === "steamPass" ? value : value.trim() })
  }

  async function create() {
    const first = FORM_FIELDS.find((f) => problems()[f])
    if (first) {
      setRow(FORM_FIELDS.indexOf(first))
      return void (await overlay.alert("Check the form", `${LABELS[first]}: ${problems()[first]}`, "error"))
    }
    const f = form()
    const ok = await overlay.confirm("Create instance",
      `Create ${f.name} on ports ${f.port}-${Number(f.port) + 3} and ${f.queryPort}${f.start ? ", then download and start the server" : ""}?`, "Create", true)
    if (!ok) return
    setPhase("running")
    const append = (line: string) => setOutput((lines) => [...lines, line].slice(-OUTPUT_LINES))
    try {
      const res = await admin.install(f, append)
      setPhase(res.code === 0 ? "done" : "failed")
      if (res.code !== 0) append(`Installer ended with code ${res.code}.`)
    } catch (error) {
      append(errorText(error))
      setPhase("failed")
    }
    await app.store.refresh()
    if (phase() === "done" && generated().length) {
      await overlay.alert("Passwords",
        generated().map((g) => `${g === "adminPass" ? "Admin (#login)" : "RCON"}: ${f[g]}`).join("\n") +
        "\nNote them now. Change them later in Admin tools, Passwords.", "success")
    }
  }

  useKeys((key) => {
    if (phase() === "running") return
    if (phase() !== "form") {
      if (key.name === "return" || key.name === "escape" || key.name === "q") props.onDone(phase() === "done" ? form().name : undefined)
      return
    }
    const n = FORM_FIELDS.length
    switch (key.name) {
      case "up": case "k": return void setRow((r) => (r - 1 + n) % n)
      case "down": case "j": return void setRow((r) => (r + 1) % n)
      case "return": case "space": return void edit(field())
      case "v": return void setShow((s) => !s)
      case "c": return void create()
      case "escape": case "q": return props.onDone()
    }
  })

  const hint = () => {
    switch (phase()) {
      case "running": return "installing..."
      case "done": return "done"
      case "failed": return "failed"
      default: return Object.keys(problems()).length ? `${Object.keys(problems()).length} to fill in` : "ready"
    }
  }

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="column" flexGrow={1} padding={1} gap={1}>
        <Panel title="New instance" hint={hint()} flexShrink={0}>
          <Table columns={COLUMNS} rows={rows()} selected={phase() === "form" ? row() : undefined}
            onSelect={setRow} onActivate={(i) => { setRow(i); void edit(FORM_FIELDS[i]!) }} />
          <Show when={phase() === "form"}>
            <text fg={theme.faint} wrapMode="word">
              The instance goes into the volume as {form().name}/. The Steam account must own DayZ; its password is kept in
              data/config/.steam.env, readable only by the server. Open the UDP ports on the host: dayz-manager ufw {form().name}
            </text>
          </Show>
        </Panel>
        <Show when={phase() !== "form"}>
          <Panel title="Installer" hint={phase() === "running" ? "the first start downloads DayZ, this takes a while" : ""} flexGrow={1} flexShrink={1}>
            <LogView lines={output()} emptyText="Starting the installer..." />
          </Panel>
        </Show>
      </box>
      <Show when={phase() === "form"} fallback={
        <KeyBar keys={phase() === "running" ? [{ key: "…", label: "installing" }] : [{ key: "enter", label: "back to the list" }]} />
      }>
        <KeyBar keys={[
          { key: "enter", label: "edit" }, { key: "v", label: show() ? "hide passwords" : "show passwords" },
          { key: "c", label: "create", color: Object.keys(problems()).length ? undefined : theme.ok }, { key: "esc", label: "cancel" },
        ]} />
      </Show>
    </box>
  )
}
