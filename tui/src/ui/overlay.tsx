// alert() and confirm() for screens. Opens Dialog/Confirm on top of the
// current screen and resolves when the user answers. Requests queue up.
import { createContext, createSignal, Match, Switch, useContext, type JSX } from "solid-js"
import { Confirm } from "./Confirm"
import { Dialog, type DialogKind } from "./Dialog"

type Request =
  | { type: "alert"; title: string; message: string; kind: DialogKind; done: () => void }
  | { type: "confirm"; title: string; message: string; yesLabel?: string; done: (yes: boolean) => void }

export type OverlayApi = {
  alert(title: string, message: string, kind?: DialogKind): Promise<void>
  confirm(title: string, message: string, yesLabel?: string): Promise<boolean>
  isOpen(): boolean
}

const OverlayContext = createContext<OverlayApi>()

export function OverlayProvider(props: { children: JSX.Element }) {
  const [queue, setQueue] = createSignal<Request[]>([])
  const push = (request: Request) => setQueue((q) => [...q, request])
  const finish = () => setQueue((q) => q.slice(1))

  const api: OverlayApi = {
    alert: (title, message, kind = "info") =>
      new Promise((resolve) => push({ type: "alert", title, message, kind, done: resolve })),
    confirm: (title, message, yesLabel) =>
      new Promise((resolve) => push({ type: "confirm", title, message, yesLabel, done: resolve })),
    isOpen: () => queue().length > 0,
  }

  const top = () => queue()[0]
  return (
    <OverlayContext.Provider value={api}>
      {props.children}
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
      </Switch>
    </OverlayContext.Provider>
  )
}

export function useOverlay(): OverlayApi {
  const api = useContext(OverlayContext)
  if (!api) throw new Error("useOverlay needs an OverlayProvider")
  return api
}
