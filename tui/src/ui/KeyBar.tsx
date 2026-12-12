// Bottom strip with the keys of the active screen: each key a light grey chip.
import { For } from "solid-js"
import { theme } from "./theme"

export type KeyHint = { key: string; label: string; color?: string }

/** inset: inside a dialog, without the strip background. */
export function KeyBar(props: { keys: KeyHint[]; inset?: boolean }) {
  return (
    <box flexDirection="row" gap={2} paddingLeft={props.inset ? 0 : 1} paddingRight={1} height={1} flexShrink={0}
      backgroundColor={props.inset ? undefined : theme.strip}>
      <For each={props.keys}>
        {(hint) => (
          <text wrapMode="none" flexShrink={0}>
            <span style={{ bg: theme.element, fg: hint.color ?? theme.label }}><strong>{` ${hint.key.toUpperCase()} `}</strong></span>
            <span style={{ fg: theme.dim }}> {hint.label}</span>
          </text>
        )}
      </For>
    </box>
  )
}
