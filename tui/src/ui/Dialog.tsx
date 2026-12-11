// Dialogs float on a dimmed screen: a panel with a colored bar instead of a
// frame, title on top, key hints at the bottom. Text wraps by word.
import type { JSX } from "solid-js"
import { useKeys } from "./keys"
import { KeyBar, type KeyHint } from "./KeyBar"
import { Panel } from "./Panel"
import { theme } from "./theme"

export type DialogKind = "info" | "success" | "error"

const DIALOG_MAX_WIDTH = 64 // columns; narrower terminals get 90% of the width

export function kindColor(kind: DialogKind): string {
  return kind === "error" ? theme.error : kind === "success" ? theme.ok : theme.accent
}

/** Frame shared by Dialog, Confirm and Prompt. */
export function Overlay(props: { title: string; kind?: DialogKind; keys: KeyHint[]; children: JSX.Element }) {
  const color = () => kindColor(props.kind ?? "info")
  return (
    <box position="absolute" top={0} left={0} width="100%" height="100%" zIndex={100}
      justifyContent="center" alignItems="center" backgroundColor={theme.backdrop}>
      <Panel title={props.title} titleColor={props.kind === "error" ? theme.error : theme.text} hint="esc"
        accent={color()} width="90%" maxWidth={DIALOG_MAX_WIDTH}>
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
    <Overlay title={props.title} kind={props.kind} keys={[{ key: "enter", label: "close" }]}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
    </Overlay>
  )
}
