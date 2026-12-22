// Numbers three rows tall for dashboard cards. Each glyph is a 3x5 pixel
// bitmap; two pixel rows share one text row through half blocks (▀ ▄ █).
import { For } from "solid-js"

/** Pixel rows of each glyph, "#" lit. Width is the length of the rows. */
const FONT: Record<string, string[]> = {
  "0": ["###", "#.#", "#.#", "#.#", "###"],
  "1": ["##.", ".#.", ".#.", ".#.", "###"],
  "2": ["###", "..#", "###", "#..", "###"],
  "3": ["###", "..#", "###", "..#", "###"],
  "4": ["#.#", "#.#", "###", "..#", "..#"],
  "5": ["###", "#..", "###", "..#", "###"],
  "6": ["###", "#..", "###", "#.#", "###"],
  "7": ["###", "..#", "..#", "..#", "..#"],
  "8": ["###", "#.#", "###", "#.#", "###"],
  "9": ["###", "#.#", "###", "..#", "###"],
  "%": ["#.#", "..#", ".#.", "#..", "#.#"],
  ".": [".", ".", ".", ".", "#"],
  "-": ["...", "...", "###", "...", "..."],
  " ": ["..", "..", "..", "..", ".."],
  G: ["###", "#..", "#.#", "#.#", "###"],
  M: ["#.#", "###", "###", "#.#", "#.#"],
  K: ["#.#", "#.#", "##.", "#.#", "#.#"],
  B: ["##.", "#.#", "##.", "#.#", "##."],
  T: ["###", ".#.", ".#.", ".#.", ".#."],
  d: ["..#", "..#", "###", "#.#", "###"],
  h: ["#..", "#..", "###", "#.#", "#.#"],
  m: ["...", "...", "###", "###", "#.#"],
  s: ["...", "###", "##.", "..#", "###"],
  w: ["...", "...", "#.#", "###", "###"],
}

export const BIG_ROWS = 3

function cell(top: boolean, bottom: boolean): string {
  return top ? (bottom ? "█" : "▀") : bottom ? "▄" : " "
}

/** The three text rows of a word; unknown characters become blanks, glyphs are one column apart. */
export function bigRows(word: string): string[] {
  const glyphs = [...word].map((ch) => FONT[ch] ?? FONT[" "]!)
  const rows: string[] = []
  for (let row = 0; row < BIG_ROWS; row++) {
    rows.push(glyphs.map((glyph) => {
      const top = glyph[row * 2]!
      const bottom = glyph[row * 2 + 1] ?? ".".repeat(top.length)
      return [...top].map((px, x) => cell(px === "#", bottom[x] === "#")).join("")
    }).join(" "))
  }
  return rows
}

export function BigText(props: { text: string; color: string }) {
  return (
    <box flexDirection="column" height={BIG_ROWS} flexShrink={0} overflow="hidden">
      <For each={bigRows(props.text)}>{(row) => <text fg={props.color} wrapMode="none">{row}</text>}</For>
    </box>
  )
}
