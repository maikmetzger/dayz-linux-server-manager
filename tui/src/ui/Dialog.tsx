// Centered box above the current screen. Text wraps by word inside the box,
// so long error messages never run past the border.
import type { JSX } from "solid-js"
import { useKeys } from "./keys"
import { KeyBar, type KeyHint } from "./KeyBar"
import { theme } from "./theme"

export type DialogKind = "info" | "success" | "error"

const DIALOG_MAX_WIDTH = 70 // columns; narrower terminals get the full width minus a margin

function kindColor(kind: DialogKind): string {
  return kind === "error" ? theme.error : kind === "success" ? theme.ok : theme.accentBright
}

/** Frame shared by Dialog and Confirm: dims nothing, just draws on top. */
export function Overlay(props: { title: string; kind?: DialogKind; keys: KeyHint[]; children: JSX.Element }) {
  return (
    <box position="absolute" top={0} left={0} width="100%" height="100%" zIndex={100}
      justifyContent="center" alignItems="center">
      {/* Same opaque black as the terminal: a line glyph sits in the middle of its cell, so a
          lighter fill would show half a cell beyond the border, and a transparent title lets the
          screen below shine through. */}
      <box border borderStyle="rounded" borderColor={kindColor(props.kind ?? "info")} title={` ${props.title} `}
        backgroundColor={theme.background} flexDirection="column" padding={1} gap={1}
        width="90%" maxWidth={DIALOG_MAX_WIDTH}>
        {props.children}
        <KeyBar keys={props.keys} />
      </box>
    </box>
  )
}

export type DialogProps = { title: string; message: string; kind?: DialogKind; onClose: () => void }

export function Dialog(props: DialogProps) {
  useKeys((key) => {
    if (key.name === "return" || key.name === "escape" || key.name === "space") props.onClose()
  })
  return (
    <Overlay title={props.title} kind={props.kind} keys={[{ key: "Enter", label: "close" }]}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
    </Overlay>
  )
}
