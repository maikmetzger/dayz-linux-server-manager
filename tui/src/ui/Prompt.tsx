// One line text input on top of the screen. Enter submits, Esc cancels.
// The input field itself takes the typed characters (it has the focus).
import { createSignal, onCleanup, onMount, Show } from "solid-js"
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
  /** Passwords: the field shows dots, the value never reaches the screen. */
  secret?: boolean
  onAnswer: (value: string | null) => void
}

const SECRET_DOT = "•"

/** One printable character typed (no control keys, no Alt/Ctrl combinations). */
function typedChar(key: { sequence?: string; ctrl?: boolean; meta?: boolean }): string | null {
  const seq = key.sequence ?? ""
  return !key.ctrl && !key.meta && seq.length === 1 && seq >= " " && seq !== "\x7f" ? seq : null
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

  function edit(next: string) {
    setValue(next)
    setError(next.trim() ? props.validate?.(next.trim()) ?? "" : "")
  }

  useKeys((key) => {
    if (key.name === "return") return submit()
    if (key.name === "escape") return props.onAnswer(null)
    if (!props.secret) return
    if (key.name === "backspace") return edit(value().slice(0, -1))
    const char = typedChar(key)
    if (char) edit(value() + char)
  })

  return (
    <Overlay title={props.title} keys={[{ key: "enter", label: "ok" }, { key: "esc", label: "cancel" }]}
      onDismiss={() => props.onAnswer(null)}>
      <text fg={theme.dim} wrapMode="word">{props.message}</text>
      <box backgroundColor={theme.element} height={1} paddingLeft={1} paddingRight={1} flexDirection="row">
        <Show when={props.secret} fallback={
        <input focused={ready()} value={props.initial ?? ""} placeholder={props.placeholder ?? ""} flexGrow={1}
          onInput={(v: string) => { setValue(v); setError(v.trim() ? props.validate?.(v.trim()) ?? "" : "") }}
          textColor={theme.text} focusedTextColor={theme.text} backgroundColor={theme.element}
          focusedBackgroundColor={theme.element} placeholderColor={theme.faint} cursorColor={theme.accent} />}>
          <text fg={value() ? theme.text : theme.faint} wrapMode="none" truncate flexGrow={1}>
            {value() ? SECRET_DOT.repeat(value().length) : props.placeholder ?? ""}
          </text>
        </Show>
      </box>
      <text fg={theme.error} height={1}>{error()}</text>
    </Overlay>
  )
}
