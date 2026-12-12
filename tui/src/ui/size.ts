// Terminal size as one shared signal per renderer. useTerminalDimensions adds
// a resize listener per caller; every panel edge asking would pile them up.
import { createRoot, createSignal, type Accessor } from "solid-js"
import { useRenderer } from "@opentui/solid"
import type { CliRenderer } from "@opentui/core"

export type ScreenSize = { width: number; height: number }

const sizes = new WeakMap<CliRenderer, Accessor<ScreenSize>>()

export function useScreenSize(): Accessor<ScreenSize> {
  const renderer = useRenderer()
  let size = sizes.get(renderer)
  if (!size) {
    // own root: the signal outlives the component that asked first
    size = createRoot(() => {
      const [value, setValue] = createSignal<ScreenSize>({ width: renderer.width, height: renderer.height })
      renderer.on("resize", (width: number, height: number) => setValue({ width, height }))
      return value
    })
    sizes.set(renderer, size)
  }
  return size
}
