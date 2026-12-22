// Dashboard card: a label with a detail on the right, a big value and a
// footer row (a sparkline or a short note). Half row edges make it a block.
import { Show, type JSX } from "solid-js"
import { BigText } from "./BigText"
import { Edge } from "./Edge"
import { theme } from "./theme"

export const CARD_HEIGHT = 7 // edge, label, three big rows, footer, edge
export const CARD_MIN_WIDTH = 18 // columns: label, detail and a four glyph value

export type StatCardProps = {
  label: string
  value: string
  color: string
  detail?: string
  footer?: JSX.Element
}

export function StatCard(props: StatCardProps) {
  return (
    <box flexDirection="column" flexGrow={1} flexBasis={0} minWidth={CARD_MIN_WIDTH} height={CARD_HEIGHT}>
      <Edge side="top" color={theme.panel} />
      <box flexDirection="column" flexGrow={1} backgroundColor={theme.panel} paddingLeft={2} paddingRight={2}>
        <box flexDirection="row" height={1}>
          <text fg={theme.dim} wrapMode="none" flexShrink={0}>{props.label.toUpperCase()}</text>
          <box flexGrow={1} />
          <Show when={props.detail}>{(detail) => <text fg={theme.faint} wrapMode="none" truncate flexShrink={1}>{detail()}</text>}</Show>
        </box>
        <BigText text={props.value} color={props.color} />
        <box height={1} flexShrink={0}>{props.footer}</box>
      </box>
      <Edge side="bottom" color={theme.panel} />
    </box>
  )
}
