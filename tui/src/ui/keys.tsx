// Key routing: only the top layer gets a key. A screen registers one layer,
// a dialog opened on top registers another and takes over until it closes,
// so one key press is never handled twice. A click on a key chip goes the
// same way (pressKey), so the mouse needs no second set of handlers.
import { createContext, onCleanup, useContext, type JSX } from "solid-js"
import { useKeyboard } from "@opentui/solid"
import type { KeyEvent } from "@opentui/core"

/** A handler returns PASS to hand the key to the layer below (tabs inside a screen). */
export const PASS = Symbol("pass")

export type KeyHandler = (key: KeyEvent) => unknown

type KeyStack = KeyHandler[]

/** A key press made up for a click: only the fields the screens read. */
export function syntheticKey(name: string): KeyEvent {
  return {
    name, sequence: name, raw: name, ctrl: false, meta: false, shift: false, option: false,
    number: false, eventType: "press", source: "raw",
    preventDefault() {}, stopPropagation() {},
  } as unknown as KeyEvent
}

const KeyContext = createContext<KeyStack>()

function dispatch(stack: KeyStack, key: KeyEvent) {
  for (let i = stack.length - 1; i >= 0; i--) {
    if (stack[i]!(key) !== PASS) return
  }
}

export function KeyProvider(props: { children: JSX.Element }) {
  const stack: KeyStack = []
  useKeyboard((key) => dispatch(stack, key))
  return <KeyContext.Provider value={stack}>{props.children}</KeyContext.Provider>
}

/** Sends a key name to the top layer, as if it was typed. */
export function usePressKey(): (name: string) => void {
  const stack = useContext(KeyContext)
  if (!stack) throw new Error("usePressKey needs a KeyProvider")
  return (name) => dispatch(stack, syntheticKey(name))
}

/** Registers a key layer for the lifetime of the calling component. */
export function useKeys(handler: KeyHandler) {
  const stack = useContext(KeyContext)
  if (!stack) throw new Error("useKeys needs a KeyProvider")
  stack.push(handler)
  onCleanup(() => {
    const index = stack.lastIndexOf(handler)
    if (index >= 0) stack.splice(index, 1)
  })
}
