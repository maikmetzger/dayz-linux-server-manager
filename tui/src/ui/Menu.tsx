// Vertical menu. The state (selection, key handling) is separate from the
// drawing, so the owning screen decides which keys go to the menu.
import { createEffect, createSignal, For, Show } from "solid-js"
import type { KeyEvent, ScrollBoxRenderable } from "@opentui/core"
import { clampSelection, firstSelectable, lastSelectable, moveSelection, type Selectable } from "./nav"
import { theme } from "./theme"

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

/** Arrow keys (or j/k) move, Home/End jump, Enter selects. handleKey returns true when it used the key. */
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

  return { items, selected, setSelected, current: () => items()[selected()], handleKey }
}

const rowId = (item: MenuItem) => `menu-row-${item.id}`

/** Scrolls when the terminal is too short for all entries; the selected entry stays visible. */
export function Menu(props: { state: MenuState }) {
  let scroll: ScrollBoxRenderable | undefined
  createEffect(() => {
    const item = props.state.current()
    if (scroll && item) scroll.scrollChildIntoView(rowId(item))
  })
  return (
    <scrollbox ref={scroll} flexGrow={0} flexShrink={1}>
      <For each={props.state.items()}>
        {(item, index) => {
          const isSelected = () => index() === props.state.selected()
          return (
            <Show when={!item.separator} fallback={<box height={1} border={["top"]} borderColor={theme.border} />}>
              <box id={rowId(item)} flexDirection="row" height={1} paddingLeft={1} paddingRight={1}
                backgroundColor={isSelected() ? theme.selectedBg : undefined}>
                <text fg={isSelected() ? theme.selectedFg : item.disabled ? theme.dim : theme.text}>
                  {(isSelected() ? "> " : "  ") + item.label}
                </text>
                <Show when={item.tag}>
                  <text fg={isSelected() ? theme.selectedFg : item.tagColor ?? theme.dim}>{" " + item.tag}</text>
                </Show>
              </box>
            </Show>
          )
        }}
      </For>
    </scrollbox>
  )
}
