// Colors shared by all components. Surfaces instead of frames: the screen is
// near black, panels are a step lighter, red is the one accent (DayZ).
import type { StatusLabel } from "../domain/docker"

export const theme = {
  background: "#0a0a0a",
  /** Laid over the screen behind a dialog (alpha blended). */
  backdrop: "#000000b0",
  panel: "#141414",
  /** Raised parts on a panel: inputs, buttons. */
  element: "#1f1f1f",
  /** Selected row, a dark red tint; the accent bar marks it as well. */
  selectedBg: "#2a1315",
  selectedFg: "#ffffff",
  border: "#2e2e2e",
  text: "#eeeeee",
  dim: "#8a8a8a",
  faint: "#4a4a4a",
  accent: "#e5484d",
  ok: "#5bd08b",
  warn: "#f5a742",
  error: "#ff6b6b",
  info: "#5c9cf5",
  /** Mod types, same hues as MOD_CL / MOD_SV in lib/colors.sh. */
  client: "#47bcff",
  server: "#ff7a6e",
} as const

/** Thin bar at the left edge of a cell: a block glyph, so no half cell sticks out like a line would. */
export const BAR = "▎"

export function statusColor(label: StatusLabel): string {
  switch (label) {
    case "RUNNING": return theme.ok
    case "STARTING":
    case "RESTARTING":
    case "PAUSED": return theme.warn
    case "UNHEALTHY": return theme.error
    default: return theme.dim
  }
}

export function statusDot(label: StatusLabel): string {
  return label === "STOPPED" || label === "NOT CREATED" ? "○" : "●"
}

/** Quiet scrollbar for every scrollbox: a dark thumb on the panel color. */
export const SCROLLBAR = { trackOptions: { foregroundColor: theme.faint, backgroundColor: theme.element } }
