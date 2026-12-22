// BattlEye RCON console. Port of rcon.sh: type a command, the server's answer
// shows below it. Up/Down walk through earlier commands; a click on a known
// command puts it into the input.
import { createSignal, For, onCleanup, onMount } from "solid-js"
import type { InputRenderable } from "@opentui/core"
import { isRunning, statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { KeyBar } from "../ui/KeyBar"
import { LogView } from "../ui/LogView"
import { Panel } from "../ui/Panel"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const HELP_WIDTH = 34
const PROMPT = "> "

/** BattlEye commands worth knowing; the text goes into the input on a click. */
export const KNOWN_COMMANDS: { text: string; about: string }[] = [
  { text: "players", about: "list players" },
  { text: "bans", about: "list bans" },
  { text: "say -1 ", about: "message to all" },
  { text: "kick ", about: "<id> [reason]" },
  { text: "#lock", about: "no new joins" },
  { text: "#unlock", about: "allow joins" },
  { text: "loadBans", about: "reload bans.txt" },
  { text: "#monitor 5", about: "performance" },
  { text: "#shutdown", about: "stop the server" },
]

/** Next index into the history for Up (-1) or Down (+1); history.length means the empty input. */
export function historyStep(length: number, index: number, step: -1 | 1): number {
  return Math.max(0, Math.min(length, index + step))
}

export function RconConsole(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const rcon = app.rcon(inst)
  const status = () => app.store.statusOf(inst)
  const [lines, setLines] = createSignal<string[]>([])
  const [history, setHistory] = createSignal<string[]>([])
  const [historyIndex, setHistoryIndex] = createSignal(0)
  const [busy, setBusy] = createSignal(false)
  const [ready, setReady] = createSignal(false)
  let input: InputRenderable | undefined
  let value = ""

  // focus after the key that opened the screen is done, or it lands in the field
  onMount(() => {
    const timer = setTimeout(() => setReady(true), 0)
    onCleanup(() => clearTimeout(timer))
  })

  const print = (...more: string[]) => setLines((all) => [...all, ...more])
  const setInput = (text: string) => {
    value = text
    if (input) input.value = text
  }

  async function send() {
    const command = value.trim()
    if (!command || busy()) return
    setInput("")
    setHistory((h) => [...h.filter((c) => c !== command), command])
    setHistoryIndex(history().length)
    print(PROMPT + command)
    if (!isRunning(status())) return print("The server is not running. Start it first.")
    setBusy(true)
    try {
      const answer = await rcon.command(command)
      print(...(answer ? answer.split("\n") : ["(no answer)"]))
    } catch (error) {
      print(`Error: ${(error as Error).message}`)
    } finally {
      setBusy(false)
    }
  }

  function walkHistory(step: -1 | 1) {
    const index = historyStep(history().length, historyIndex(), step)
    setHistoryIndex(index)
    setInput(history()[index] ?? "")
  }

  useKeys((key) => {
    switch (key.name) {
      case "return": return void send()
      case "up": return walkHistory(-1)
      case "down": return walkHistory(1)
      case "escape": return props.onBack()
    }
    if (key.ctrl && key.name === "l") setLines([])
  })

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="RCON console" status={statusLabel(status())} busy={busy() ? "waiting for the server" : undefined} />
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Panel title="Console" hint={`${lines().length} lines`} flexGrow={1} flexShrink={1} gap={0}>
          <LogView lines={lines()} emptyText="Type a BattlEye command below, e.g. players." />
          <box flexDirection="row" height={1} flexShrink={0} backgroundColor={theme.element} paddingLeft={1}>
            <text fg={theme.accent} flexShrink={0}><strong>{PROMPT}</strong></text>
            <input ref={input} focused={ready() && !overlay.isOpen()} placeholder="command" flexGrow={1}
              onInput={(v: string) => (value = v)}
              textColor={theme.text} focusedTextColor={theme.text} backgroundColor={theme.element}
              focusedBackgroundColor={theme.element} placeholderColor={theme.faint} cursorColor={theme.accent} />
          </box>
        </Panel>
        <Panel title="Commands" width={HELP_WIDTH} flexShrink={0} gap={0}>
          <For each={KNOWN_COMMANDS}>
            {(cmd) => (
              <box flexDirection="row" height={1} onMouseDown={() => setInput(cmd.text)}>
                <text fg={theme.text} width={13} flexShrink={0} wrapMode="none">{cmd.text.trim()}</text>
                <text fg={theme.dim} wrapMode="none" truncate>{cmd.about}</text>
              </box>
            )}
          </For>
        </Panel>
      </box>
      <KeyBar keys={[
        { key: "enter", label: "send" },
        { key: "up", label: "history" },
        { key: "ctrl+l", label: "clear" },
        { key: "esc", label: "back" },
      ]} />
    </box>
  )
}
