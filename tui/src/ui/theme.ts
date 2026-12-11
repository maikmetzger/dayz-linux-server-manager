// Colors shared by all components. DayZ look: warm charcoal with an olive
// tint, khaki for labels, blood red as the one accent. Surfaces instead of
// line frames, so no line glyph ever sits next to a filled cell.
import type { StatusLabel } from "../domain/docker"

export const theme = {
  background: "#0d0e0b",
  /** Laid over the screen behind a dialog (alpha blended). */
  backdrop: "#000000b8",
  panel: "#171914",
  /** Title strips of panels, the header and the key bar. */
  strip: "#23261d",
  /** Raised parts on a panel: inputs, key chips, buttons. */
  element: "#2c3024",
  selectedBg: "#4a1e1b",
  selectedFg: "#ffffff",
  text: "#e6e2d6",
  dim: "#8f8b7c",
  faint: "#55524a",
  accent: "#c8362d",
  /** Labels and titles: the khaki of DayZ menus. */
  khaki: "#c2ad74",
  ok: "#86b86a",
  warn: "#e0a53a",
  error: "#e5534b",
  info: "#6aa5c9",
  /** Mod types, same hues as MOD_CL / MOD_SV in lib/colors.sh. */
  client: "#47bcff",
  server: "#ff7a6e",
} as const

/** Marker in front of the selected row. */
export const MARKER = "›"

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
