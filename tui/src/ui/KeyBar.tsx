// Footer with the key hints of the active screen.
import { For } from "solid-js"
import { theme } from "./theme"

export type KeyHint = { key: string; label: string }

export function KeyBar(props: { keys: KeyHint[] }) {
  return (
    <box flexDirection="row" gap={2} paddingLeft={1} height={1} flexShrink={0}>
      <For each={props.keys}>
        {(hint) => (
          <text>
            <span style={{ fg: theme.accentBright }}>{hint.key}</span>
            <span style={{ fg: theme.dim }}> {hint.label}</span>
          </text>
        )}
      </For>
    </box>
  )
}
