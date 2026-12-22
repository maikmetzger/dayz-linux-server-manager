// Ban list. Port of ban_list_menu (lib/players.sh): the records of
// bans.json with reason, duration and expiry; unban removes the record and
// the bans.txt line and reloads the bans.
import { createSignal, onMount } from "solid-js"
import type { Instance } from "../domain/instances"
import { banDateText, banDurationText, listBans, PlayerAdmin, type BanRow } from "../domain/players"
import type { RconClient } from "../domain/rcon"
import { useApp } from "../app/context"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Column } from "../ui/Table"
import { PASS, useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const COLUMNS: Column[] = [
  { title: "PLAYER NAME", grow: 2 },
  { title: "REASON", grow: 2 },
  { title: "DURATION", width: 11 },
  { title: "BANNED AT", width: 17 },
  { title: "EXPIRES", width: 17 },
  { title: "GUID", grow: 1 },
]

export function BansPane(props: { instance: Instance; rcon: RconClient; extraKeys: KeyHint[] }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const admin = new PlayerAdmin(app.runner, app.python, props.rcon, inst)
  const [bans, setBans] = createSignal<BanRow[]>([])
  const [selected, setSelected] = createSignal(0)
  const [error, setError] = createSignal("")

  async function refresh() {
    try {
      setBans(await listBans(app.python, inst))
      setError("")
    } catch (err) {
      setBans([])
      setError((err as Error).message)
    }
    setSelected((s) => Math.max(0, Math.min(s, bans().length - 1)))
  }
  onMount(() => void refresh())

  async function unban(ban: BanRow, message = `Unban '${ban.name}'?`) {
    if (!(await overlay.confirm("Unban", message, "Unban"))) return
    try {
      const outcome = await admin.unban(ban.guid)
      if (outcome.warnings.length) await overlay.alert("Partial", `Unbanned '${ban.name}' in bans.txt, but ${outcome.warnings[0]}.`)
      else overlay.toast("Unbanned", `'${ban.name}'`)
    } catch (err) {
      await overlay.alert("Unban failed", (err as Error).message, "error")
    }
    await refresh()
  }

  async function details(ban: BanRow) {
    const text = [
      `GUID: ${ban.guid || "-"}`,
      `Banned: ${banDateText(ban.bannedAt)}`,
      `Expires: ${banDateText(ban.expires)}`,
      `Reason: ${ban.reason}`,
    ].join("\n")
    if ((await overlay.choose(`Ban: ${ban.name}`, text, ["Unban player"])) === 0) {
      await unban(ban, `Unban '${ban.name}'?\n\nThey will be able to rejoin immediately.`)
    }
  }

  useKeys((key) => {
    switch (key.name) {
      case "up": return void setSelected((s) => Math.max(0, s - 1))
      case "down": return void setSelected((s) => Math.min(bans().length - 1, s + 1))
      case "r": return void refresh()
    }
    const ban = bans()[selected()]
    if (ban && key.name === "return") return void details(ban)
    if (ban && key.name === "u") return void unban(ban)
    return PASS
  })

  const rows = () => bans().map((b) => [
    { text: b.name },
    { text: b.reason, color: theme.dim },
    { text: banDurationText(b.minutes), color: b.minutes > 0 ? theme.warn : theme.error },
    { text: banDateText(b.bannedAt), color: theme.dim },
    { text: banDateText(b.expires), color: theme.dim },
    { text: b.guid || "-", color: theme.dim },
  ])

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="column" flexGrow={1} padding={1}>
        <Panel title="Ban list" hint={`${bans().length} ban${bans().length === 1 ? "" : "s"}`} flexGrow={1} flexShrink={1}>
          {error()
            ? <text fg={theme.error} wrapMode="word">Error: {error()}</text>
            : <Table columns={COLUMNS} rows={rows()} selected={selected()} shrink
                emptyText="No bans recorded (press R to refresh)."
                onSelect={setSelected} onActivate={(i) => { const b = bans()[i]; if (b) void details(b) }} />}
        </Panel>
      </box>
      <KeyBar keys={[{ key: "enter", label: "details" }, { key: "u", label: "unban" }, { key: "r", label: "refresh" }, ...props.extraKeys]} />
    </box>
  )
}
