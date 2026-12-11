// Key routing: only the top layer gets a key. A screen registers one layer,
// a dialog opened on top registers another and takes over until it closes,
// so one key press is never handled twice.
import { createContext, onCleanup, useContext, type JSX } from "solid-js"
import { useKeyboard } from "@opentui/solid"
import type { KeyEvent } from "@opentui/core"

export type KeyHandler = (key: KeyEvent) => void

type KeyStack = KeyHandler[]

const KeyContext = createContext<KeyStack>()

export function KeyProvider(props: { children: JSX.Element }) {
  const stack: KeyStack = []
  useKeyboard((key) => stack.at(-1)?.(key))
  return <KeyContext.Provider value={stack}>{props.children}</KeyContext.Provider>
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
