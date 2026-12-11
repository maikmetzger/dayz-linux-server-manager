// Top line: where you are (DayZ / instance / screen) on the left, live state on
// the right. The sync flag must be obvious (CLAUDE.md), so it is a badge.
import { Show } from "solid-js"
import type { StatusLabel } from "../domain/docker"
import { Badge } from "./Panel"
import { statusColor, statusDot, theme } from "./theme"

export type HeaderProps = {
  /** Screen name after the instance, e.g. "Mod Manager". */
  title?: string
  instance?: string
  status?: StatusLabel
  needsSync?: boolean
  updateCount?: number
  busy?: string
}

export function updateText(count: number): string {
  return count > 0 ? `${count} MOD UPDATE${count > 1 ? "S" : ""}` : ""
}

export function Header(props: HeaderProps) {
  return (
    <box flexDirection="row" height={1} flexShrink={0} gap={2} paddingLeft={2} paddingRight={2} marginTop={1}>
      <text wrapMode="none" truncate flexShrink={1}>
        <span style={{ fg: theme.accent }}><strong>DayZ</strong></span>
        <Show when={props.instance}>
          {(name) => <><span style={{ fg: theme.faint }}>{"  /  "}</span><span style={{ fg: theme.text }}><strong>{name()}</strong></span></>}
        </Show>
        <Show when={props.title}>
          {(title) => <><span style={{ fg: theme.faint }}>{"  /  "}</span><span style={{ fg: theme.dim }}>{title()}</span></>}
        </Show>
      </text>
      <box flexGrow={1} />
      <Show when={props.busy}>{(busy) => <text fg={theme.warn} wrapMode="none" flexShrink={0}>{busy()}...</text>}</Show>
      <Show when={props.needsSync}><Badge text="SYNC NEEDED" color={theme.warn} /></Show>
      <Show when={!props.needsSync && updateText(props.updateCount ?? 0)}>
        {(text) => <Badge text={text()} color={theme.info} />}
      </Show>
      <Show when={props.status}>
        {(status) => (
          <text wrapMode="none" flexShrink={0}>
            <span style={{ fg: statusColor(status()) }}>{statusDot(status())}</span>
            <span style={{ fg: theme.dim }}> {status().toLowerCase()}</span>
          </text>
        )}
      </Show>
    </box>
  )
}
