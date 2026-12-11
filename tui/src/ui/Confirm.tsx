// Yes/No question. Default answer is No; Esc always answers No.
import { createSignal } from "solid-js"
import { useKeys } from "./keys"
import { Overlay } from "./Dialog"
import { theme } from "./theme"

export type ConfirmProps = {
  title: string
  message: string
  yesLabel?: string
  defaultYes?: boolean
  onAnswer: (yes: boolean) => void
}

export function Confirm(props: ConfirmProps) {
  const [yes, setYes] = createSignal(props.defaultYes ?? false)
  useKeys((key) => {
    switch (key.name) {
      case "left": case "right": case "tab": case "h": case "l": return setYes((v) => !v)
      case "y": return props.onAnswer(true)
      case "n": case "escape": return props.onAnswer(false)
      case "return": return props.onAnswer(yes())
    }
  })
  const button = (label: string, active: boolean) => (
    <box paddingLeft={2} paddingRight={2} backgroundColor={active ? theme.accent : theme.element}>
      <text fg={active ? theme.selectedFg : theme.dim}>{active ? <strong>{label.toUpperCase()}</strong> : label.toUpperCase()}</text>
    </box>
  )
  return (
    <Overlay title={props.title} kind="info"
      keys={[{ key: "y/n", label: "answer" }, { key: "←→", label: "choose" }, { key: "enter", label: "ok" }]}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
      <box flexDirection="row" gap={2}>
        {button(props.yesLabel ?? "Yes", yes())}
        {button("No", !yes())}
      </box>
    </Overlay>
  )
}
