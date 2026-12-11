// Top line: app title, instance, live status and the sync flag that must be obvious (CLAUDE.md).
import { Show } from "solid-js"
import type { StatusLabel } from "../domain/docker"
import { statusColor, statusDot, theme } from "./theme"

export type HeaderProps = {
  title: string
  instance?: string
  status?: StatusLabel
  needsSync?: boolean
  updateCount?: number
  busy?: string
}

export function updateText(count: number): string {
  return count > 0 ? `[${count} MOD UPDATE${count > 1 ? "S" : ""}]` : ""
}

export function Header(props: HeaderProps) {
  return (
    <box flexDirection="row" height={1} flexShrink={0} gap={1} paddingLeft={1} paddingRight={1} backgroundColor={theme.headerBg}>
      <text fg={theme.selectedFg} wrapMode="none" truncate flexShrink={1}>
        <strong>{props.title}</strong>
        <Show when={props.instance}>{(name) => <span> : {name()}</span>}</Show>
      </text>
      <box flexGrow={1} />
      <text wrapMode="none" flexShrink={0}>
        <Show when={props.busy}>{(busy) => <span style={{ fg: theme.warn }}>{busy()}...  </span>}</Show>
        <Show when={props.needsSync}><span style={{ fg: theme.warn }}>[SYNC NEEDED]  </span></Show>
        <Show when={!props.needsSync && updateText(props.updateCount ?? 0)}>
          {(text) => <span style={{ fg: theme.warn }}>{text()}  </span>}
        </Show>
        <Show when={props.status}>
          {(status) => <span style={{ fg: statusColor(status()) }}>{statusDot(status())} {status()}</span>}
        </Show>
      </text>
    </box>
  )
}
