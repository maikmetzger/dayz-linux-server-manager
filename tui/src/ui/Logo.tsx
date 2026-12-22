// "DAYZ" in heavy block capitals for the start screen, cut like a stencil (the
// gaps in D and A), with "SERVER MANAGER" spaced out below in light grey.
// Only full blocks: they fill their cell edge to edge in every terminal font.
import { For } from "solid-js"
import { theme } from "./theme"

/** One string per text row, "#" is a block. Strokes are two columns wide (cells are tall). */
const FONT: Record<string, string[]> = {
  D: ["###### ", "##   ##", "##   ##", "##   ##", "## ### "],
  A: [" ##### ", "##   ##", "## ####", "##   ##", "##   ##"],
  Y: ["##   ##", "##   ##", " ## ## ", "  ###  ", "  ###  "],
  Z: ["#######", "    ## ", "  ###  ", " ##    ", "#######"],
}

const LETTER_GAP = 2

export function blockWord(word: string): string[] {
  const rows = FONT[word[0]!]!.length
  return Array.from({ length: rows }, (_, row) =>
    [...word].map((ch) => FONT[ch]?.[row] ?? "").join(" ".repeat(LETTER_GAP)).replace(/#/g, "█"))
}

const LINES = blockWord("DAYZ")
const SUBTITLE = [..."SERVER MANAGER"].join(" ")

export const LOGO_WIDTH = LINES[0]!.length
export const LOGO_HEIGHT = LINES.length + 2 // plus gap and subtitle

export function Logo() {
  return (
    <box flexDirection="column" alignItems="center" flexShrink={0}>
      <For each={LINES}>{(line) => <text fg={theme.accent} wrapMode="none">{line}</text>}</For>
      <text fg={theme.label} wrapMode="none" marginTop={1}><strong>{SUBTITLE}</strong></text>
    </box>
  )
}
