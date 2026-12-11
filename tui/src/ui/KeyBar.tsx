// Footer with the key hints of the active screen: key bright, meaning muted.
import { For } from "solid-js"
import { theme } from "./theme"

export type KeyHint = { key: string; label: string; color?: string }

export function KeyBar(props: { keys: KeyHint[]; inset?: boolean }) {
  return (
    <box flexDirection="row" gap={3} paddingLeft={props.inset ? 0 : 2} paddingRight={2} height={1} flexShrink={0}
      marginBottom={props.inset ? 0 : 1}>
      <For each={props.keys}>
        {(hint) => (
          <text wrapMode="none" flexShrink={0}>
            <span style={{ fg: hint.color ?? theme.text }}>{hint.key}</span>
            <span style={{ fg: theme.dim }}> {hint.label}</span>
          </text>
        )}
      </For>
    </box>
  )
}
