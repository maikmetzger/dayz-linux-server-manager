// Online players. Port of players_menu (lib/players.sh): a table with join
// time, time online, ping and GUID; kick, ban, message and details. Refreshes
// by itself while it is open (PORTING: "player list (auto refresh)").
import { createSignal, onCleanup, onMount, Show } from "solid-js"
import { isRunning } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { parseBanDuration, PlayerAdmin, readMaxPlayers, syncPlayers, timeText, type PlayerRow } from "../domain/players"
import type { RconClient } from "../domain/rcon"
import { useApp } from "../app/context"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Column } from "../ui/Table"
import { PASS, useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const AUTO_REFRESH_MS = 15_000 // RCON round trip is cheap; 15 s keeps the list fresh without flooding the log
const DEFAULT_REASON = "Banned by admin"

const COLUMNS: Column[] = [
  { title: "ID", width: 5 },
  { title: "PLAYER NAME", grow: 2 },
  { title: "JOINED", width: 18 },
  { title: "TIME", width: 8 },
  { title: "PING", width: 7 },
  { title: "GUID", grow: 1 },
]

export function PlayersPane(props: { instance: Instance; rcon: RconClient; extraKeys: KeyHint[] }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const admin = new PlayerAdmin(app.runner, app.python, props.rcon, inst)
  const [players, setPlayers] = createSignal<PlayerRow[]>([])
  const [error, setError] = createSignal("")
  const [maxPlayers, setMaxPlayers] = createSignal(0)
  const [selected, setSelected] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const [updated, setUpdated] = createSignal("")

  async function refresh() {
    if (busy()) return
    setBusy(true)
    try {
      setMaxPlayers(await readMaxPlayers(inst))
      if (!isRunning(app.store.statusOf(inst))) throw new Error("The server is not running.")
      const result = await props.rcon.players()
      if (result.error) throw new Error(result.error)
      setPlayers(await syncPlayers(app.python, inst, result))
      setError("")
      setSelected((s) => Math.max(0, Math.min(s, players().length - 1)))
    } catch (err) {
      setPlayers([])
      setError((err as Error).message)
    } finally {
      setUpdated(new Date().toLocaleTimeString("en-GB"))
      setBusy(false)
    }
  }

  onMount(() => {
    void refresh()
    const timer = setInterval(() => { if (!overlay.isOpen()) void refresh() }, AUTO_REFRESH_MS)
    onCleanup(() => clearInterval(timer))
  })

  /** Runs one player action; errors become a dialog, the list refreshes afterwards. */
  async function guarded(step: () => Promise<void>) {
    try {
      await step()
    } catch (err) {
      await overlay.alert("Failed", (err as Error).message, "error")
    }
    await refresh()
  }

  const current = () => players()[selected()]

  async function message(player: PlayerRow) {
    const text = await overlay.prompt("Send message", `Message to ${player.name}:`)
    if (!text) return
    await guarded(async () => {
      await admin.message(player.name, text)
      overlay.toast("Message sent", "Message sent to server chat")
    })
  }

  async function kick(player: PlayerRow) {
    if (!(await overlay.confirm("Kick", `Kick '${player.name}' from server?\n\nThey can rejoin at any time.`, "Kick"))) return
    await guarded(async () => {
      await admin.kick(player.name)
      overlay.toast("Kick sent", `Kicked '${player.name}'`)
    })
  }

  async function ban(player: PlayerRow) {
    const input = await overlay.prompt(`Ban ${player.name}`, "Ban duration (30m, 2h, 7d, perm):", {
      initial: "perm",
      validate: (v) => (parseBanDuration(v) ? null : "Use 30m, 2h, 7d or perm."),
    })
    const duration = input ? parseBanDuration(input) : null
    if (!duration) return
    const reason = (await overlay.prompt("Ban reason", "Reason for ban:")) ?? null
    if (reason === null) return
    const why = reason || DEFAULT_REASON
    if (!(await overlay.confirm("Ban", `Ban '${player.name}' for ${duration.human}?\n\nReason: ${why}`, "Ban", true))) return
    await guarded(async () => {
      const outcome = await admin.ban(player, duration, why)
      if (outcome.warnings.length) {
        await overlay.alert("Partial", `Banned '${player.name}' for ${duration.human}, with warnings:\n- ${outcome.warnings.join("\n- ")}`)
      } else overlay.toast("Banned", `'${player.name}' for ${duration.human}`)
    })
  }

  async function details(player: PlayerRow) {
    const text = `Player #${player.id} · Ping ${player.ping}ms · Online ${timeText(player.minutes)}\nGUID: ${player.guid || "(lobby, not verified yet)"}`
    const choice = await overlay.choose(player.name, text, ["Send message", "Kick", "Ban"])
    if (choice === 0) await message(player)
    if (choice === 1) await kick(player)
    if (choice === 2) await ban(player)
  }

  useKeys((key) => {
    const player = current()
    switch (key.name) {
      case "up": return void setSelected((s) => Math.max(0, s - 1))
      case "down": return void setSelected((s) => Math.min(players().length - 1, s + 1))
      case "r": return void refresh()
    }
    if (!player) return PASS
    switch (key.name) {
      case "return": return void details(player)
      case "k": return void kick(player)
      case "b": return void ban(player)
      case "m": return void message(player)
    }
    return PASS
  })

  const rows = () => players().map((p) => [
    { text: `#${p.id}`, color: theme.dim },
    { text: p.name },
    { text: p.joined, color: theme.dim },
    { text: timeText(p.minutes), color: theme.dim },
    { text: `${p.ping}ms`, color: Number(p.ping) > 150 ? theme.warn : theme.dim },
    { text: p.guid || "lobby", color: p.guid ? theme.dim : theme.warn },
  ])
  const hint = () => `${busy() ? "refreshing... " : ""}online ${players().length} / ${maxPlayers() || "?"}${updated() ? ` · ${updated()}` : ""}`

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="column" flexGrow={1} padding={1}>
        <Panel title="Players" hint={hint()} flexGrow={1} flexShrink={1}>
          <Show when={!error()} fallback={<text fg={theme.error} wrapMode="word">Error: {error()}</text>}>
            <Table columns={COLUMNS} rows={rows()} selected={selected()} shrink
              emptyText="No players online (press R to refresh)."
              onSelect={setSelected} onActivate={(i) => { const p = players()[i]; if (p) void details(p) }} />
          </Show>
        </Panel>
      </box>
      <KeyBar keys={[
        { key: "enter", label: "actions" },
        { key: "k", label: "kick" },
        { key: "b", label: "ban" },
        { key: "m", label: "message" },
        { key: "r", label: "refresh" },
        ...props.extraKeys,
      ]} />
    </box>
  )
}
