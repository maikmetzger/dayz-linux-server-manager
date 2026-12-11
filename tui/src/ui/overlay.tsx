// alert(), confirm() and prompt() for screens: open on top of the current
// screen and resolve when the user answers; requests queue up. toast() shows a
// note above the key bar, bottom right, that goes away by itself and takes no keys.
import { createContext, createSignal, For, Match, onCleanup, Show, Switch, useContext, type JSX } from "solid-js"
import { Confirm } from "./Confirm"
import { Dialog, kindColor, type DialogKind } from "./Dialog"
import { Panel } from "./Panel"
import { Prompt } from "./Prompt"
import { theme } from "./theme"

const TOAST_MS = 4000 // how long a toast stays
const TOAST_MAX = 3 // older toasts are dropped beyond this
const TOAST_WIDTH = 46

type Toast = { id: number; title: string; message: string; kind: DialogKind }

type Request =
  | { type: "alert"; title: string; message: string; kind: DialogKind; done: () => void }
  | { type: "confirm"; title: string; message: string; yesLabel?: string; done: (yes: boolean) => void }
  | { type: "prompt"; title: string; message: string; options: PromptOptions; done: (value: string | null) => void }

export type PromptOptions = { initial?: string; placeholder?: string; validate?: (value: string) => string | null }

export type OverlayApi = {
  alert(title: string, message: string, kind?: DialogKind): Promise<void>
  confirm(title: string, message: string, yesLabel?: string): Promise<boolean>
  /** Text input; null when cancelled. */
  prompt(title: string, message: string, options?: PromptOptions): Promise<string | null>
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
  onCleanup(() => timers.forEach(clearTimeout))

  const api: OverlayApi = {
    alert: (title, message, kind = "info") =>
      new Promise((resolve) => push({ type: "alert", title, message, kind, done: resolve })),
    confirm: (title, message, yesLabel) =>
      new Promise((resolve) => push({ type: "confirm", title, message, yesLabel, done: resolve })),
    prompt: (title, message, options = {}) =>
      new Promise((resolve) => push({ type: "prompt", title, message, options, done: resolve })),
    toast: (title, message = "", kind = "success") => {
      const id = nextToast++
      setToasts((list) => [...list, { id, title, message, kind }].slice(-TOAST_MAX))
      const timer = setTimeout(() => {
        timers.delete(timer)
        setToasts((list) => list.filter((t) => t.id !== id))
      }, TOAST_MS)
      timers.add(timer)
    },
    isOpen: () => queue().length > 0,
  }

  const top = () => queue()[0]
  return (
    <OverlayContext.Provider value={api}>
      {props.children}
      <box position="absolute" bottom={2} right={2} width={TOAST_WIDTH} zIndex={90} flexDirection="column">
        <For each={toasts()}>
          {(toast, index) => (
            <>
              {/* opaque gap, so the screen does not show through between two toasts */}
              <Show when={index() > 0}><box height={1} backgroundColor={theme.background} /></Show>
              <Panel title={toast.title} accent={kindColor(toast.kind)} background={theme.element} paddingY={0} gap={0}>
                <text fg={theme.dim} wrapMode="word">{toast.message}</text>
              </Panel>
            </>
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
            <Confirm title={request.title} message={request.message} yesLabel={request.yesLabel}
              onAnswer={(yes) => { finish(); request.done(yes) }} />
          )}
        </Match>
        <Match when={top()?.type === "prompt" && (top() as Extract<Request, { type: "prompt" }>)} keyed>
          {(request) => (
            <Prompt title={request.title} message={request.message} {...request.options}
              onAnswer={(value) => { finish(); request.done(value) }} />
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
