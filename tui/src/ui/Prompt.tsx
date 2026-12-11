// One line text input on top of the screen. Enter submits, Esc cancels.
// The input field itself takes the typed characters (it has the focus).
import { createSignal, onCleanup, onMount } from "solid-js"
import { Overlay } from "./Dialog"
import { useKeys } from "./keys"
import { theme } from "./theme"

export type PromptProps = {
  title: string
  message: string
  initial?: string
  placeholder?: string
  /** Error text for the current value, null when it is fine. */
  validate?: (value: string) => string | null
  onAnswer: (value: string | null) => void
}

export function Prompt(props: PromptProps) {
  const [value, setValue] = createSignal(props.initial ?? "")
  const [error, setError] = createSignal("")
  // Focus after the key that opened the prompt is done, or it lands in the field ("a" for add).
  const [ready, setReady] = createSignal(false)
  onMount(() => {
    const timer = setTimeout(() => setReady(true), 0)
    onCleanup(() => clearTimeout(timer))
  })

  function submit() {
    const problem = props.validate?.(value().trim()) ?? null
    if (problem) return setError(problem)
    props.onAnswer(value().trim())
  }

  useKeys((key) => {
    if (key.name === "return") submit()
    if (key.name === "escape") props.onAnswer(null)
  })

  return (
    <Overlay title={props.title} keys={[{ key: "Enter", label: "ok" }, { key: "Esc", label: "cancel" }]}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
      <box border borderStyle="single" borderColor={theme.border} height={3}>
        <input focused={ready()} value={props.initial ?? ""} placeholder={props.placeholder ?? ""}
          onInput={(v: string) => { setValue(v); setError(v.trim() ? props.validate?.(v.trim()) ?? "" : "") }} textColor={theme.text} />
      </box>
      <text fg={theme.error}>{error()}</text>
    </Overlay>
  )
}
