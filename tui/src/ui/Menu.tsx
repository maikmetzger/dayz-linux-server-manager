// Vertical menu. The state (selection, key handling) is separate from the
// drawing, so the owning screen decides which keys go to the menu.
import { createEffect, createSignal, For, Show } from "solid-js"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { clampSelection, firstSelectable, lastSelectable, moveSelection, type Selectable } from "./nav"
import { MARKER, SCROLLBAR, theme } from "./theme"

export type MenuItem = Selectable & {
  id: string
  label: string
  /** Short text after the label, e.g. "[SYNC NEEDED]" or "classic". */
  tag?: string
  tagColor?: string
}

export function separator(id: string): MenuItem {
  return { id, label: "", separator: true }
}

export type MenuState = ReturnType<typeof createMenuState>

/** Arrow keys (or j/k) move, Home/End jump, Enter selects; the mouse hovers and clicks. handleKey returns true when it used the key. */
export function createMenuState(items: () => MenuItem[], onSelect: (item: MenuItem) => void, initial?: number) {
  const [selected, setSelected] = createSignal(initial ?? firstSelectable(items()))
  // keep the selection valid when the items change (an instance disappears)
  createEffect(() => setSelected((index) => clampSelection(items(), index)))

  function handleKey(key: KeyEvent): boolean {
    const list = items()
    switch (key.name) {
      case "up": case "k": setSelected(moveSelection(list, selected(), -1)); return true
      case "down": case "j": setSelected(moveSelection(list, selected(), 1)); return true
      case "home": setSelected(firstSelectable(list)); return true
      case "end": setSelected(lastSelectable(list)); return true
      case "return": {
        const item = list[selected()]
        if (item && !item.separator && !item.disabled) onSelect(item)
        return true
      }
    }
    return false
  }

  /** Mouse: moving over an entry selects it, a click runs the entry. Rows listen to move, not over:
   *  OpenTUI sends over to whatever appears under a resting pointer, so a new screen would
   *  select the row under the click that opened it. */
  function hover(index: number) {
    const item = items()[index]
    if (item && !item.separator && !item.disabled) setSelected(index)
  }
  function click(index: number) {
    const item = items()[index]
    if (!item || item.separator || item.disabled) return
    setSelected(index)
    onSelect(item)
  }

  return { items, selected, setSelected, current: () => items()[selected()], handleKey, hover, click }
}

const rowId = (item: MenuItem) => `menu-row-${item.id}`

/** Scrolls when the terminal is too short for all entries; the selected entry stays visible.
 * Separators are a blank line, the selected entry gets the tinted background and the accent bar. */
export function Menu(props: { state: MenuState }) {
  let scroll: ScrollBoxRenderable | undefined
  createEffect(() => {
    const item = props.state.current()
    if (scroll && item) scroll.scrollChildIntoView(rowId(item))
  })
  return (
    <scrollbox scrollbarOptions={SCROLLBAR} ref={scroll} flexGrow={0} flexShrink={1}>
      <For each={props.state.items()}>
        {(item, index) => {
          const isSelected = () => index() === props.state.selected()
          const labelColor = () => (isSelected() ? theme.selectedFg : item.disabled ? theme.faint : theme.text)
          return (
            <Show when={!item.separator} fallback={<box height={1} />}>
              <box id={rowId(item)} flexDirection="row" height={1} paddingRight={1}
                backgroundColor={isSelected() ? theme.selectedBg : undefined}
                onMouseMove={() => props.state.hover(index())} onMouseDown={() => props.state.click(index())}>
                <text fg={theme.accent} width={2} flexShrink={0}><strong>{isSelected() ? MARKER : " "}</strong></text>
                <text fg={labelColor()} wrapMode="none" truncate flexShrink={1}>
                  {isSelected() ? <strong>{item.label}</strong> : item.label}
                </text>
                <box flexGrow={1} />
                <Show when={item.tag}>
                  <text fg={item.tagColor ?? theme.faint} wrapMode="none" flexShrink={0}>{" " + item.tag}</text>
                </Show>
              </box>
            </Show>
          )
        }}
      </For>
    </scrollbox>
  )
}
