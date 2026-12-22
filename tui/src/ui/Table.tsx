// Table with a header row and one highlighted row. Column widths are fixed
// or flexible; the layout engine does the arithmetic, text is cut at the cell edge.
import { createEffect, createUniqueId, For } from "solid-js"
import type { ScrollBoxRenderable } from "@opentui/core"
import { MARKER, SCROLLBAR, theme } from "./theme"

export type Column = { title: string; width?: number; grow?: number }

export type Cell = { text: string; color?: string }

export type TableProps = {
  columns: Column[]
  rows: Cell[][]
  selected?: number
  emptyText?: string
  /** Give up height to siblings and scroll (long lists); otherwise the table keeps its full height. */
  shrink?: boolean
  /** Mouse: a click on a row selects it, a click on the selected row activates it. */
  onSelect?: (index: number) => void
  onActivate?: (index: number) => void
}

/** Colored cells keep their color on the selected row (status stays readable), plain ones turn white and bold. */
function CellBox(props: { column: Column; cell: Cell; fg?: string; selected?: boolean }) {
  const color = () => props.fg ?? (props.selected && props.cell.color === theme.dim ? theme.text : props.cell.color)
    ?? (props.selected ? theme.selectedFg : theme.text)
  return (
    // flexible cells start from 0: with the text as basis two grow columns would split differently per row
    <box width={props.column.width} flexGrow={props.column.grow ?? (props.column.width ? 0 : 1)}
      flexBasis={props.column.width ? undefined : 0}
      flexShrink={props.column.width ? 0 : 1} paddingRight={1} height={1} overflow="hidden">
      <text fg={color()} wrapMode="none" truncate>{props.selected ? <strong>{props.cell.text}</strong> : props.cell.text}</text>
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
      <box flexDirection="row" paddingLeft={2} flexShrink={0}>
        <For each={props.columns}>
          {(column) => <CellBox column={column} cell={{ text: column.title }} fg={theme.dim} />}
        </For>
      </box>
      <scrollbox scrollbarOptions={SCROLLBAR} ref={scroll} flexGrow={0} flexShrink={1} maxHeight={Math.max(1, props.rows.length)}>
        <For each={props.rows} fallback={<text fg={theme.dim} paddingLeft={2}>{props.emptyText ?? "Nothing here."}</text>}>
          {(row, index) => {
            const isSelected = () => index() === props.selected
            return (
              <box id={prefix + index()} flexDirection="row" backgroundColor={isSelected() ? theme.selectedBg : undefined}
                onMouseDown={() => (isSelected() ? props.onActivate?.(index()) : props.onSelect?.(index()))}>
                <text fg={theme.accent} width={2} flexShrink={0}><strong>{isSelected() ? MARKER : " "}</strong></text>
                <For each={props.columns}>
                  {(column, c) => (
                    <CellBox column={column} cell={row[c()] ?? { text: "" }} selected={isSelected()} />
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
