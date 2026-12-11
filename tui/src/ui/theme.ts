// Colors of the DayZ theme (black background, red accents), shared by all components.
import type { StatusLabel } from "../domain/docker"

export const theme = {
  accent: "#c00000",
  accentBright: "#ff4040",
  text: "#e0e0e0",
  dim: "#808080",
  border: "#5a5a5a",
  selectedBg: "#a00000",
  selectedFg: "#ffffff",
  ok: "#40c040",
  warn: "#ffcc00",
  error: "#ff5050",
  /** Opaque terminal black, for boxes drawn on top of a screen. */
  background: "#000000",
  headerBg: "#3a0000",
} as const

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

/** ASCII first (CLAUDE.md): a filled or empty dot is the only symbol. */
export function statusDot(label: StatusLabel): string {
  return label === "STOPPED" || label === "NOT CREATED" ? "o" : "*"
}
