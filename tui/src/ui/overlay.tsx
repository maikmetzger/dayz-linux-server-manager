// alert(), confirm() and prompt() for screens: open on top of the current
// screen and resolve when the user answers; requests queue up. toast() shows a
// note above the key bar, bottom right, that goes away by itself or on a click
// and takes no keys.
import { createContext, createSignal, For, Match, onCleanup, Switch, useContext, type JSX } from "solid-js"
import { Choice } from "./Choice"
import { Confirm } from "./Confirm"
import { Dialog, kindColor, type DialogKind } from "./Dialog"
import { Panel } from "./Panel"
import { Prompt } from "./Prompt"
import { theme } from "./theme"
import { errorText, onAppError } from "../app/errors"

const TOAST_MS = 4000 // how long a toast stays
const TOAST_MAX = 3 // older toasts are dropped beyond this
const TOAST_WIDTH = 46

type Toast = { id: number; title: string; message: string; kind: DialogKind }

type Request =
  | { type: "alert"; title: string; message: string; kind: DialogKind; done: () => void }
  | { type: "confirm"; title: string; message: string; yesLabel?: string; defaultYes?: boolean; done: (yes: boolean) => void }
  | { type: "prompt"; title: string; message: string; options: PromptOptions; done: (value: string | null) => void }
  | { type: "choose"; title: string; message: string; options: string[]; done: (index: number | null) => void }

export type PromptOptions = { initial?: string; placeholder?: string; validate?: (value: string) => string | null; secret?: boolean }

export type OverlayApi = {
  alert(title: string, message: string, kind?: DialogKind): Promise<void>
  /** Yes/No; No is preselected unless defaultYes (Esc always answers No). */
  confirm(title: string, message: string, yesLabel?: string, defaultYes?: boolean): Promise<boolean>
  /** Text input; null when cancelled. */
  prompt(title: string, message: string, options?: PromptOptions): Promise<string | null>
  /** One of a few options; the index, null when cancelled. */
  choose(title: string, message: string, options: string[]): Promise<number | null>
  /** Short feedback that needs no answer (success messages). */
  toast(title: string, message?: string, kind?: DialogKind): void
  isOpen(): boolean
}

const OverlayContext = createContext<OverlayApi>()

export function OverlayProvider(props: { children: JSX.Element }) {
  const [queue, setQueue] = createSignal<Request[]>([])
  const push = (request: Request) => setQueue((q) => [...q, request])
  const finish = () => setQueue((q) => q.slice(1))
  const [toasts, setToasts] = createSignal<Toast[]>([])
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let nextToast = 0
  const dismissToast = (id: number) => setToasts((list) => list.filter((t) => t.id !== id))
  onCleanup(() => timers.forEach(clearTimeout))

  const api: OverlayApi = {
    alert: (title, message, kind = "info") =>
      new Promise((resolve) => push({ type: "alert", title, message, kind, done: resolve })),
    confirm: (title, message, yesLabel, defaultYes) =>
      new Promise((resolve) => push({ type: "confirm", title, message, yesLabel, defaultYes, done: resolve })),
    prompt: (title, message, options = {}) =>
      new Promise((resolve) => push({ type: "prompt", title, message, options, done: resolve })),
    choose: (title, message, options) =>
      new Promise((resolve) => push({ type: "choose", title, message, options, done: resolve })),
    toast: (title, message = "", kind = "success") => {
      const id = nextToast++
      setToasts((list) => [...list, { id, title, message, kind }].slice(-TOAST_MAX))
      const timer = setTimeout(() => {
        timers.delete(timer)
        dismissToast(id)
      }, TOAST_MS)
      timers.add(timer)
    },
    isOpen: () => queue().length > 0,
  }
  onCleanup(onAppError((error) => void api.alert("Unexpected error", errorText(error), "error")))

  const top = () => queue()[0]
  return (
    <OverlayContext.Provider value={api}>
      {props.children}
      <box position="absolute" bottom={2} right={2} width={TOAST_WIDTH} zIndex={90} flexDirection="column">
        <For each={toasts()}>
          {(toast) => (
            <Panel title={toast.title} accent={kindColor(toast.kind)} background={theme.element} paddingY={0} gap={0}
              edges onMouseDown={() => dismissToast(toast.id)}>
              <text fg={theme.dim} wrapMode="word">{toast.message}</text>
            </Panel>
          )}
        </For>
      </box>
      <Switch>
        <Match when={top()?.type === "alert" && (top() as Extract<Request, { type: "alert" }>)} keyed>
          {(request) => (
            <Dialog title={request.title} message={request.message} kind={request.kind}
              onClose={() => { finish(); request.done() }} />
          )}
        </Match>
        <Match when={top()?.type === "confirm" && (top() as Extract<Request, { type: "confirm" }>)} keyed>
          {(request) => (
            <Confirm title={request.title} message={request.message} yesLabel={request.yesLabel} defaultYes={request.defaultYes}
              onAnswer={(yes) => { finish(); request.done(yes) }} />
          )}
        </Match>
        <Match when={top()?.type === "prompt" && (top() as Extract<Request, { type: "prompt" }>)} keyed>
          {(request) => (
            <Prompt title={request.title} message={request.message} {...request.options}
              onAnswer={(value) => { finish(); request.done(value) }} />
          )}
        </Match>
        <Match when={top()?.type === "choose" && (top() as Extract<Request, { type: "choose" }>)} keyed>
          {(request) => (
            <Choice title={request.title} message={request.message} options={request.options}
              onAnswer={(index) => { finish(); request.done(index) }} />
          )}
        </Match>
      </Switch>
    </OverlayContext.Provider>
  )
}

export function useOverlay(): OverlayApi {
  const api = useContext(OverlayContext)
  if (!api) throw new Error("useOverlay needs an OverlayProvider")
  return api
}
