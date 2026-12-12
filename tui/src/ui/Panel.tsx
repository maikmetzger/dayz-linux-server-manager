// A surface one step lighter than the screen with an optional title strip:
// a red square, the title in light grey capitals, a muted hint on the right.
// No line glyphs: nothing sticks out half a cell past a fill.
import { Show, type JSX } from "solid-js"
import { theme } from "./theme"

export type PanelProps = {
  title?: string
  /** Muted text at the right end of the title strip. */
  hint?: string
  /** Color of the square in front of the title. */
  accent?: string
  titleColor?: string
  /** Background of the title strip (dialogs use their kind color). */
  stripColor?: string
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

function TitleStrip(props: PanelProps) {
  const onColor = () => !!props.stripColor // dark text on a colored strip
  return (
    <box flexDirection="row" height={1} flexShrink={0} paddingLeft={1} paddingRight={1}
      backgroundColor={props.stripColor ?? theme.strip}>
      <text wrapMode="none" truncate flexShrink={1}>
        <Show when={!onColor()}><span style={{ fg: props.accent ?? theme.accent }}>■ </span></Show>
        <span style={{ fg: props.titleColor ?? (onColor() ? theme.background : theme.label) }}>
          <strong>{(props.title ?? "").toUpperCase()}</strong>
        </span>
      </text>
      <box flexGrow={1} />
      <Show when={props.hint}>
        {(hint) => <text fg={onColor() ? theme.background : theme.dim} wrapMode="none" flexShrink={0}>{hint()}</text>}
      </Show>
    </box>
  )
}

export function Panel(props: PanelProps) {
  return (
    <box flexDirection="column" backgroundColor={props.background ?? theme.panel}
      width={props.width} maxWidth={props.maxWidth} height={props.height}
      flexGrow={props.flexGrow ?? 0} flexShrink={props.flexShrink ?? 0}>
      <Show when={props.title || props.hint}><TitleStrip {...props} /></Show>
      <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={props.paddingY ?? 1}
        paddingBottom={props.paddingY ?? 1} gap={props.gap ?? 1} flexGrow={1} flexShrink={1}>
        {props.children}
      </box>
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
