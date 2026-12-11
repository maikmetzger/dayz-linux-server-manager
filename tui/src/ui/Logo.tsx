// "dayz manager" in pixel letters for the start screen. Each text row holds
// two pixel rows (half blocks), so only █ ▀ ▄ are drawn: block glyphs fill
// their cell edge to edge in every terminal font.
import { For } from "solid-js"
import { theme } from "./theme"

const PIXEL_ROWS = 8 // ascender 2, body 5, descender 1

/** Glyphs, one string per pixel row, "#" is set. */
const FONT: Record<string, string[]> = {
  d: ["...#", "...#", "####", "#..#", "#..#", "#..#", "####", "...."],
  a: ["....", "....", "####", "...#", "####", "#..#", "####", "...."],
  y: ["....", "....", "#..#", "#..#", "#..#", "####", "...#", "####"],
  z: ["....", "....", "####", "...#", ".##.", "#...", "####", "...."],
  m: [".....", ".....", "#####", "#.#.#", "#.#.#", "#.#.#", "#.#.#", "....."],
  n: ["....", "....", "####", "#..#", "#..#", "#..#", "#..#", "...."],
  g: ["....", "....", "####", "#..#", "#..#", "####", "...#", "####"],
  e: ["....", "....", "####", "#..#", "####", "#...", "####", "...."],
  r: ["....", "....", "####", "#...", "#...", "#...", "#...", "...."],
}

const LETTER_GAP = 1
const WORD_GAP = 2

/** Text rows of one word: pixel rows paired into half block characters. */
export function pixelWord(word: string): string[] {
  const pixels = Array.from({ length: PIXEL_ROWS }, (_, row) =>
    [...word].map((ch) => FONT[ch]?.[row] ?? "").join(".".repeat(LETTER_GAP)))
  const lines: string[] = []
  for (let row = 0; row < PIXEL_ROWS; row += 2) {
    const top = pixels[row]!
    const bottom = pixels[row + 1]!
    lines.push([...top].map((t, i) => {
      const b = bottom[i] === "#"
      if (t === "#") return b ? "█" : "▀"
      return b ? "▄" : " "
    }).join(""))
  }
  return lines
}

const WORDS: { text: string; color: string }[] = [
  { text: "dayz", color: theme.accent },
  { text: "manager", color: theme.dim },
]

const RENDERED = WORDS.map((w) => ({ ...w, lines: pixelWord(w.text) }))

export const LOGO_WIDTH = RENDERED.reduce((sum, w) => sum + w.lines[0]!.length, 0) + WORD_GAP * (WORDS.length - 1)
export const LOGO_HEIGHT = PIXEL_ROWS / 2

export function Logo() {
  return (
    <box flexDirection="column" alignItems="center" flexShrink={0}>
      <For each={RENDERED[0]!.lines}>
        {(_, row) => (
          <text wrapMode="none">
            <For each={RENDERED}>
              {(word, i) => (
                <span style={{ fg: word.color }}>{(i() > 0 ? " ".repeat(WORD_GAP) : "") + word.lines[row()]}</span>
              )}
            </For>
          </text>
        )}
      </For>
    </box>
  )
}
