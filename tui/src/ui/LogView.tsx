// Scrolling log lines: errors red, warnings orange, the rest muted. Follows
// the end while it is scrolled to the bottom (sticky), like tail -f.
import { For, Show } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { SCROLLBAR, theme } from "./theme"

const ERROR = /\b(error|exception|fatal|crash|failed)\b/i
const WARNING = /\b(warn|warning)\b/i

export function lineColor(line: string): string {
  if (ERROR.test(line)) return theme.error
  if (WARNING.test(line)) return theme.warn
  return theme.dim
}

export type LogViewProps = {
  lines: string[]
  emptyText?: string
  ref?: (scroll: ScrollBoxRenderable) => void
}

export function LogView(props: LogViewProps) {
  return (
    <scrollbox ref={props.ref} scrollbarOptions={SCROLLBAR} stickyScroll stickyStart="bottom" flexGrow={1}>
      <Show when={props.lines.length > 0} fallback={<text fg={theme.faint}>{props.emptyText ?? "No output yet."}</text>}>
        <For each={props.lines}>{(line) => <text fg={lineColor(line)} wrapMode="char">{line || " "}</text>}</For>
      </Show>
    </scrollbox>
  )
}
