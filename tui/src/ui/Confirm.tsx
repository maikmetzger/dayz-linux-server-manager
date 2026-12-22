// Yes/No question. Default answer is No unless defaultYes; Esc always answers No. The buttons
// are blocks with half row edges; the mouse points and clicks them.
import { createSignal } from "solid-js"
import { Edge } from "./Edge"
import { useKeys } from "./keys"
import { Overlay } from "./Dialog"
import { theme } from "./theme"

const BUTTON_PADDING = 3 // columns left and right of a button label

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
  const button = (label: string, value: boolean) => {
    const active = () => yes() === value
    const color = () => (active() ? theme.accent : theme.element)
    const width = label.length + BUTTON_PADDING * 2
    return (
      <box flexDirection="column" width={width} onMouseMove={() => setYes(value)} onMouseDown={() => props.onAnswer(value)}>
        <Edge side="top" color={color()} width={width} />
        <box paddingLeft={BUTTON_PADDING} backgroundColor={color()} height={1}>
          <text fg={active() ? theme.selectedFg : theme.dim}>{active() ? <strong>{label.toUpperCase()}</strong> : label.toUpperCase()}</text>
        </box>
        <Edge side="bottom" color={color()} width={width} />
      </box>
    )
  }
  return (
    <Overlay title={props.title} kind="info" onDismiss={() => props.onAnswer(false)}
      keys={[{ key: "y/n", label: "answer" }, { key: "←→", label: "choose" }, { key: "enter", label: "ok" }]}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
      <box flexDirection="row" gap={2}>
        {button(props.yesLabel ?? "Yes", true)}
        {button("No", false)}
      </box>
    </Overlay>
  )
}
