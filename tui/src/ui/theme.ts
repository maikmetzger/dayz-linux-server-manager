// Colors shared by all components: neutral near black surfaces, light grey
// labels, red as the one accent (DayZ). Surfaces instead of line frames, so
// no line glyph ever sits next to a filled cell.
import type { StatusLabel } from "../domain/docker"

export const theme = {
  background: "#0b0b0b",
  /** Laid over the screen behind a dialog (alpha blended). */
  backdrop: "#000000b0",
  panel: "#151515",
  /** Title strips of panels, the header and the key bar. */
  strip: "#1e1e1e",
  /** Raised parts on a panel: inputs, key chips, buttons. */
  element: "#292929",
  /** Selected row, a dark red tint; the marker shows it as well. */
  selectedBg: "#2a1315",
  selectedFg: "#ffffff",
  text: "#eeeeee",
  dim: "#8a8a8a",
  faint: "#4a4a4a",
  accent: "#e5484d",
  /** Panel titles, key chips and info labels. */
  label: "#d0d0d0",
  ok: "#5bd08b",
  warn: "#f5a742",
  error: "#ff6b6b",
  info: "#5c9cf5",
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
