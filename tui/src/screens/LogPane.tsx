// A followed log inside a screen: docker logs or tail -F of a file. "/"
// filters the lines, PgUp/PgDn and Home/End scroll; other keys go to the screen.
import { createSignal, onCleanup, onMount } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { useApp } from "../app/context"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { LogView } from "../ui/LogView"
import { Panel } from "../ui/Panel"
import { PASS, useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"

const LINE_LIMIT = 3000 // lines kept in memory, older ones drop off the top
const PAGE = 10 // rows per PgUp / PgDn

export type LogPaneProps = {
  title: string
  command: string[]
  /** Read stderr too (docker logs). */
  stderr?: boolean
  emptyText?: string
  extraKeys?: KeyHint[]
}

/** Lines that contain the filter, case insensitive; all lines without a filter. */
export function filterLines(lines: string[], filter: string): string[] {
  if (!filter) return lines
  const needle = filter.toLowerCase()
  return lines.filter((line) => line.toLowerCase().includes(needle))
}

export function LogPane(props: LogPaneProps) {
  const app = useApp()
  const overlay = useOverlay()
  const [lines, setLines] = createSignal<string[]>([])
  const [filter, setFilter] = createSignal("")
  const [ended, setEnded] = createSignal(false)
  let scroll: ScrollBoxRenderable | undefined

  onMount(() => {
    const handle = app.runner.stream(props.command, (line) => {
      setLines((all) => (all.length >= LINE_LIMIT ? [...all.slice(-LINE_LIMIT + 1), line] : [...all, line]))
    }, { stderr: props.stderr })
    void handle.done.then(() => setEnded(true))
    onCleanup(() => handle.stop())
  })

  async function askFilter() {
    const value = await overlay.prompt("Filter", "Show only lines that contain:", { initial: filter() })
    if (value !== null) setFilter(value)
  }

  useKeys((key) => {
    switch (key.name) {
      case "/": return void askFilter()
      case "c": return void setFilter("")
      case "pageup": return void scroll?.scrollBy(-PAGE)
      case "pagedown": return void scroll?.scrollBy(PAGE)
      case "home": return void scroll?.scrollTo(0)
      case "end": return void scroll?.scrollTo(scroll.scrollHeight)
    }
    return PASS
  })

  const shown = () => filterLines(lines(), filter())
  const hint = () => {
    const parts = [`${shown().length} lines`]
    if (filter()) parts.unshift(`filter "${filter()}"`)
    if (ended()) parts.push("ended")
    return parts.join(" · ")
  }

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="column" flexGrow={1} padding={1}>
        <Panel title={props.title} hint={hint()} flexGrow={1} flexShrink={1} gap={0}>
          <LogView lines={shown()} ref={(s) => (scroll = s)}
            emptyText={filter() ? "No line matches the filter." : props.emptyText ?? "Waiting for output..."} />
        </Panel>
      </box>
      <KeyBar keys={[
        { key: "/", label: "filter" },
        ...(filter() ? [{ key: "c", label: "clear" }] : []),
        { key: "pgup", label: "scroll", press: "pageup" },
        { key: "end", label: "follow" },
        ...(props.extraKeys ?? []),
      ]} />
    </box>
  )
}
