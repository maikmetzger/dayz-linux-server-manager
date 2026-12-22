// Last line of defence for errors no screen caught. Bun ends the process on an
// unhandled promise rejection without restoring the terminal (raw mode, alt
// screen, mouse tracking stay on), so main.tsx routes them here and the
// overlay shows them as an alert instead.
type Handler = (error: unknown) => void

let handler: Handler | undefined
const pending: unknown[] = []

/** The overlay registers itself; errors reported before that are replayed. */
export function onAppError(next: Handler): () => void {
  handler = next
  for (const error of pending.splice(0)) next(error)
  return () => {
    if (handler === next) handler = undefined
  }
}

export function reportAppError(error: unknown): void {
  if (handler) handler(error)
  else pending.push(error)
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
