// Server control over RCON. Port of server_control_menu (lib/server_control.sh):
// shutdown (optionally warning the players first), lock, unlock and a short
// performance sample. The last answer stays visible on the right.
import { createSignal, Show } from "solid-js"
import { isRunning, statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import type { RconAction, RconResult } from "../domain/rcon"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { createMenuState, Menu, separator, type MenuItem } from "../ui/Menu"
import { Panel } from "../ui/Panel"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const MENU_WIDTH = 30
const WARN_SECONDS = 30 // as the Bash screen: the warning names the real delay
const WARN_MESSAGE = `[ADMIN] Server shutting down in ${WARN_SECONDS} seconds!`
const WARN_PAUSE_MS = WARN_SECONDS * 1000
const MONITOR_SECONDS = "5" // length of the performance sample

const ITEMS: MenuItem[] = [
  { id: "shutdown", label: "Shutdown server" },
  { id: "lock", label: "Lock server" },
  { id: "unlock", label: "Unlock server" },
  { id: "monitor", label: "Monitor performance" },
  separator("s1"),
  { id: "back", label: "Back" },
]

const DESCRIPTIONS: Record<string, string> = {
  shutdown: `Stops the DayZ process and with it the container (Docker restarts it only after a crash). Players can get a ${WARN_SECONDS} second warning first.`,
  lock: "No new connections; players already on the server stay.",
  unlock: "Allows new connections again.",
  monitor: "Samples the server's performance for 5 seconds (FPS, memory, players).",
  back: "Back to the main menu.",
}

type Outcome = { title: string; text: string; ok: boolean }

export function ServerControl(props: { instance: Instance; onBack: () => void; pauseMs?: number }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const rcon = app.rcon(inst)
  const [busy, setBusy] = createSignal("")
  const [outcome, setOutcome] = createSignal<Outcome>()
  const status = () => app.store.statusOf(inst)

  async function run(label: string, action: RconAction, args: string[] = []): Promise<RconResult | null> {
    setBusy(label)
    try {
      return await rcon.action(action, args)
    } catch (error) {
      await overlay.alert("RCON failed", (error as Error).message, "error")
      return null
    } finally {
      setBusy("")
    }
  }

  /** Shows the answer: a toast for success, an error dialog otherwise. */
  async function report(result: RconResult | null, title: string, done: string) {
    if (!result) return
    if (result.success) {
      setOutcome({ title, text: result.response || done, ok: true })
      overlay.toast(title, done)
    } else {
      setOutcome({ title, text: result.error ?? "Unknown error", ok: false })
      await overlay.alert(`${title} failed`, result.error ?? "Unknown error", "error")
    }
  }

  async function shutdown() {
    const sure = await overlay.confirm("Shutdown server",
      "This will disconnect all players and stop the DayZ process. The container stops with it; start the server again from the main menu.", "Shutdown")
    if (!sure) return
    if (await overlay.confirm("Warn players", "Warn players before shutdown?", "Warn", true)) {
      const warned = await run("warning players", "say", ["--message", WARN_MESSAGE])
      if (!warned) return
      overlay.toast("Notice", "Warning sent to players")
      setBusy(`shutdown in ${WARN_SECONDS} s`)
      await new Promise((resolve) => setTimeout(resolve, props.pauseMs ?? WARN_PAUSE_MS))
      setBusy("")
    }
    await report(await run("shutdown", "shutdown"), "Shutdown", "Server shutdown command sent")
  }

  async function monitor() {
    const result = await run("monitoring", "monitor", ["--seconds", MONITOR_SECONDS])
    if (!result) return
    if (result.success) setOutcome({ title: "Performance", text: result.response || "No data", ok: true })
    else await report(result, "Monitor", "")
  }

  async function choose(item: MenuItem) {
    if (item.id === "back") return props.onBack()
    if (busy()) return
    if (!isRunning(status())) return overlay.alert("Not running", "The server must be running to use RCON.")
    if (item.id === "shutdown") return shutdown()
    if (item.id === "lock") return report(await run("locking", "lock"), "Locked", "Server locked: no new connections allowed")
    if (item.id === "unlock") return report(await run("unlocking", "unlock"), "Unlocked", "Server unlocked: new connections allowed")
    if (item.id === "monitor") return monitor()
  }

  const menu = createMenuState(() => ITEMS, (item) => void choose(item))
  useKeys((key) => {
    if (menu.handleKey(key)) return
    if (key.name === "escape" || key.name === "q" || key.name === "backspace") props.onBack()
  })

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Server control" status={statusLabel(status())} busy={busy() || undefined} />
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Panel title="RCON actions" width={MENU_WIDTH} flexShrink={0}>
          <Menu state={menu} />
        </Panel>
        <box flexDirection="column" flexGrow={1} gap={1}>
          <Panel title="About" flexShrink={0}>
            <text fg={theme.dim} wrapMode="word">{DESCRIPTIONS[menu.current()?.id ?? "back"]}</text>
          </Panel>
          <Panel title={outcome()?.title ?? "Last answer"} flexGrow={1} flexShrink={1}
            accent={outcome() && !outcome()!.ok ? theme.error : undefined}>
            <Show when={outcome()} fallback={<text fg={theme.faint}>Answers of the server show up here.</text>}>
              {(o) => <text fg={o().ok ? theme.text : theme.error} wrapMode="word">{o().text}</text>}
            </Show>
          </Panel>
        </box>
      </box>
      <KeyBar keys={[{ key: "enter", label: "run" }, { key: "esc", label: "back" }]} />
    </box>
  )
}
