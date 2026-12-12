// Bottom strip with the keys of the active screen: each key a light grey chip.
// A chip with one key is clickable and lights up under the mouse.
import { createSignal, For } from "solid-js"
import { usePressKey } from "./keys"
import { theme } from "./theme"

export type KeyHint = {
  key: string
  label: string
  color?: string
  /** Key name a click sends; derived from key when it is a single key. */
  press?: string
}

const NAMES: Record<string, string> = { enter: "return", esc: "escape", space: "space", tab: "tab", del: "delete" }

/** The key a click on the chip sends, undefined for groups like "y/n" or "←→". */
export function clickKey(hint: KeyHint): string | undefined {
  if (hint.press) return hint.press
  const key = hint.key.toLowerCase()
  return NAMES[key] ?? ([...key].length === 1 ? key : undefined)
}

function Chip(props: { hint: KeyHint; press: (name: string) => void }) {
  const [hover, setHover] = createSignal(false)
  const name = () => clickKey(props.hint)
  const lit = () => hover() && !!name()
  return (
    <text wrapMode="none" flexShrink={0}
      onMouseOver={() => setHover(true)} onMouseOut={() => setHover(false)}
      onMouseDown={() => { const key = name(); if (key) props.press(key) }}>
      <span style={{ bg: lit() ? theme.accent : theme.element, fg: lit() ? theme.selectedFg : props.hint.color ?? theme.label }}>
        <strong>{` ${props.hint.key.toUpperCase()} `}</strong>
      </span>
      <span style={{ fg: lit() ? theme.text : theme.dim }}> {props.hint.label}</span>
    </text>
  )
}

/** inset: inside a dialog, without the strip background. */
export function KeyBar(props: { keys: KeyHint[]; inset?: boolean }) {
  const press = usePressKey()
  return (
    <box flexDirection="row" gap={2} paddingLeft={props.inset ? 0 : 1} paddingRight={1} height={1} flexShrink={0}
      backgroundColor={props.inset ? undefined : theme.strip}>
      <For each={props.keys}>{(hint) => <Chip hint={hint} press={press} />}</For>
    </box>
  )
}
