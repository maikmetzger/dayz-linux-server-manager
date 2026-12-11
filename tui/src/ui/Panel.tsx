// A surface one step lighter than the screen, optionally with a colored bar
// on the left edge and a title line. Replaces framed boxes: no line glyphs, no
// half cells sticking out, less noise.
import { Show, type JSX } from "solid-js"
import { theme } from "./theme"

const BAR_CHARS = {
  topLeft: "▎", bottomLeft: "▎", vertical: "▎", leftT: "▎",
  topRight: " ", bottomRight: " ", horizontal: " ", topT: " ", bottomT: " ", rightT: " ", cross: " ",
}

export type PanelProps = {
  title?: string
  /** Muted text at the right end of the title line. */
  hint?: string
  /** Color of the left bar; no bar without it. */
  accent?: string
  titleColor?: string
  background?: string
  width?: number | `${number}%`
  maxWidth?: number
  height?: number
  flexGrow?: number
  flexShrink?: number
  paddingY?: number
  gap?: number
  children: JSX.Element
}

export function Panel(props: PanelProps) {
  return (
    <box flexDirection="column" backgroundColor={props.background ?? theme.panel}
      border={props.accent ? ["left"] : false} customBorderChars={BAR_CHARS} borderColor={props.accent}
      paddingLeft={props.accent ? 1 : 2} paddingRight={2} paddingTop={props.paddingY ?? 1} paddingBottom={props.paddingY ?? 1}
      gap={props.gap ?? 1} width={props.width} maxWidth={props.maxWidth} height={props.height}
      flexGrow={props.flexGrow ?? 0} flexShrink={props.flexShrink ?? 0}>
      <Show when={props.title || props.hint}>
        <box flexDirection="row" height={1} flexShrink={0}>
          <text fg={props.titleColor ?? theme.text} wrapMode="none" truncate flexShrink={1}><strong>{props.title ?? ""}</strong></text>
          <box flexGrow={1} />
          <Show when={props.hint}>{(hint) => <text fg={theme.dim} wrapMode="none" flexShrink={0}>{hint()}</text>}</Show>
        </box>
      </Show>
      {props.children}
    </box>
  )
}

/** Short label on a colored background, e.g. SYNC NEEDED. */
export function Badge(props: { text: string; color: string }) {
  return (
    <text wrapMode="none" flexShrink={0}>
      <span style={{ bg: props.color, fg: theme.background }}><strong>{` ${props.text} `}</strong></span>
    </text>
  )
}
