// A row of tabs under the header; the active one is a filled chip, every tab
// is clickable. The screen keeps the state and binds Tab / number keys.
import { createSignal, For } from "solid-js"
import { theme } from "./theme"

export type TabItem = { id: string; label: string }

function Tab(props: { item: TabItem; index: number; active: boolean; onSelect: (id: string) => void }) {
  const [hover, setHover] = createSignal(false)
  const bg = () => (props.active ? theme.panel : hover() ? theme.element : theme.background)
  return (
    <text wrapMode="none" flexShrink={0} onMouseOver={() => setHover(true)} onMouseOut={() => setHover(false)}
      onMouseDown={() => props.onSelect(props.item.id)}>
      <span style={{ bg: bg(), fg: props.active ? theme.accent : theme.faint }}>{` ${props.index + 1} `}</span>
      <span style={{ bg: bg(), fg: props.active ? theme.text : theme.dim }}>
        {props.active ? <strong>{`${props.item.label} `}</strong> : `${props.item.label} `}
      </span>
    </text>
  )
}

export function Tabs(props: { items: TabItem[]; active: string; onSelect: (id: string) => void }) {
  return (
    <box flexDirection="row" height={1} flexShrink={0} gap={1} paddingLeft={1}>
      <For each={props.items}>
        {(item, index) => <Tab item={item} index={index()} active={item.id === props.active} onSelect={props.onSelect} />}
      </For>
    </box>
  )
}

/** Next tab id for Tab / Shift+Tab, wrapping around. */
export function nextTab(items: TabItem[], active: string, step: 1 | -1): string {
  const index = items.findIndex((item) => item.id === active)
  return items[(index + step + items.length) % items.length]!.id
}
