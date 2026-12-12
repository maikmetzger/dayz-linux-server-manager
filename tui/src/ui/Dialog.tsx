// Dialogs float on a dimmed screen: a panel whose title strip carries the
// kind color (grey info, green success, red error). Text wraps by word.
import type { JSX } from "solid-js"
import type { BoxRenderable } from "@opentui/core"
import { useKeys } from "./keys"
import { KeyBar, type KeyHint } from "./KeyBar"
import { Panel } from "./Panel"
import { theme } from "./theme"

export type DialogKind = "info" | "success" | "error"

const DIALOG_MAX_WIDTH = 64 // columns; narrower terminals get 90% of the width

export function kindColor(kind: DialogKind): string {
  return kind === "error" ? theme.error : kind === "success" ? theme.ok : theme.label
}

/** Frame shared by Dialog, Confirm and Prompt. A click beside the panel dismisses it. */
export function Overlay(props: { title: string; kind?: DialogKind; keys: KeyHint[]; onDismiss?: () => void; children: JSX.Element }) {
  const color = () => kindColor(props.kind ?? "info")
  let backdrop: BoxRenderable | undefined
  return (
    <box ref={backdrop} position="absolute" top={0} left={0} width="100%" height="100%" zIndex={100}
      justifyContent="center" alignItems="center" backgroundColor={theme.backdrop}
      onMouseDown={(event) => { if (event.target === backdrop) props.onDismiss?.() }}>
      <Panel title={props.title} hint="ESC" stripColor={color()} width="90%" maxWidth={DIALOG_MAX_WIDTH}>
        {props.children}
        <KeyBar keys={props.keys} inset />
      </Panel>
    </box>
  )
}

export type DialogProps = { title: string; message: string; kind?: DialogKind; onClose: () => void }

export function Dialog(props: DialogProps) {
  useKeys((key) => {
    if (key.name === "return" || key.name === "escape" || key.name === "space") props.onClose()
  })
  return (
    <Overlay title={props.title} kind={props.kind} keys={[{ key: "enter", label: "close" }]} onDismiss={props.onClose}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
    </Overlay>
  )
}
