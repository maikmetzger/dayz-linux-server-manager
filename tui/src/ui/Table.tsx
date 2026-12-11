// Table with a header row and one highlighted row. Column widths are fixed
// or flexible; the layout engine does the arithmetic, text is cut at the cell edge.
import { createEffect, createUniqueId, For } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { theme } from "./theme"

export type Column = { title: string; width?: number; grow?: number }

export type Cell = { text: string; color?: string }

export type TableProps = {
  columns: Column[]
  rows: Cell[][]
  selected?: number
  emptyText?: string
  /** Give up height to siblings and scroll (long lists); otherwise the table keeps its full height. */
  shrink?: boolean
}

function CellBox(props: { column: Column; cell: Cell; fg?: string }) {
  return (
    <box width={props.column.width} flexGrow={props.column.grow ?? (props.column.width ? 0 : 1)}
      flexShrink={props.column.width ? 0 : 1} paddingRight={1} height={1} overflow="hidden">
      <text fg={props.fg ?? props.cell.color ?? theme.text} wrapMode="none" truncate>{props.cell.text}</text>
    </box>
  )
}

/** Rows scroll when they do not fit; the selected row stays visible. */
export function Table(props: TableProps) {
  const prefix = `table-${createUniqueId()}-row-`
  let scroll: ScrollBoxRenderable | undefined
  createEffect(() => {
    const index = props.selected
    if (scroll && index !== undefined && index < props.rows.length) scroll.scrollChildIntoView(prefix + index)
  })
  return (
    <box flexDirection="column" flexShrink={props.shrink ? 1 : 0}>
      <box flexDirection="row" paddingLeft={1} border={["bottom"]} borderColor={theme.border}>
        <For each={props.columns}>
          {(column) => <CellBox column={column} cell={{ text: column.title }} fg={theme.dim} />}
        </For>
      </box>
      <scrollbox ref={scroll} flexGrow={0} flexShrink={1} maxHeight={Math.max(1, props.rows.length)}>
      <For each={props.rows} fallback={<text fg={theme.dim} paddingLeft={1}>{props.emptyText ?? "Nothing here."}</text>}>
        {(row, index) => {
          const isSelected = () => index() === props.selected
          return (
            <box id={prefix + index()} flexDirection="row" paddingLeft={1} backgroundColor={isSelected() ? theme.selectedBg : undefined}>
              <For each={props.columns}>
                {(column, c) => (
                  <CellBox column={column} cell={row[c()] ?? { text: "" }} fg={isSelected() ? theme.selectedFg : undefined} />
                )}
              </For>
            </box>
          )
        }}
      </For>
      </scrollbox>
    </box>
  )
}
