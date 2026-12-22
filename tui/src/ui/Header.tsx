// Top strip like a game HUD: DAYZ tag, where you are, live state on the right.
// The sync flag must be obvious (CLAUDE.md), so it is a badge.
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
  /** Muted text at the right end when there is no status. */
  note?: string
}

export function updateText(count: number): string {
  return count > 0 ? `${count} MOD UPDATE${count > 1 ? "S" : ""}` : ""
}

export function Header(props: HeaderProps) {
  return (
    <box flexDirection="row" height={1} flexShrink={0} gap={2} paddingRight={1} backgroundColor={theme.strip}>
      <Badge text="DAYZ" color={theme.accent} />
      <text wrapMode="none" truncate flexShrink={1}>
        <Show when={props.instance}>{(name) => <span style={{ fg: theme.text }}><strong>{name().toUpperCase()}</strong></span>}</Show>
        <Show when={props.instance && props.title}><span style={{ fg: theme.faint }}>{"  ›  "}</span></Show>
        <Show when={props.title}>{(title) => <span style={{ fg: theme.label }}>{title().toUpperCase()}</span>}</Show>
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
            <span style={{ fg: statusColor(status()) }}>{statusDot(status())} {status()}</span>
          </text>
        )}
      </Show>
      <Show when={!props.status && props.note}>{(note) => <text fg={theme.dim} wrapMode="none" flexShrink={0}>{note()}</text>}</Show>
    </box>
  )
}
