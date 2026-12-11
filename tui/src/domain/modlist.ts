// Edits of mods.txt / servermods.txt as pure text functions. They follow the
// Bash functions in lib/mods.sh line by line, so both UIs write the same
// files (tui/test/modlist-parity.test.ts runs both and compares).
import type { ModType } from "./mods"

const escape = (id: string) => id.replace(/[^0-9]/g, "")
/** Lines with the ID, commented out or not (grep "^\s*#?\s*ID\s*$"). */
const anyLine = (id: string) => new RegExp(`^\\s*#?\\s*${escape(id)}\\s*$`)

/** Lines as bash mapfile reads them: no trailing empty entry for the final newline. */
function toLines(text: string): string[] {
  if (text === "") return []
  const lines = text.split("\n")
  if (lines.at(-1) === "") lines.pop()
  return lines
}

/** printf "%s\n" "${lines[@]}": every line ends with a newline. */
function fromLines(lines: string[]): string {
  return lines.map((l) => l + "\n").join("")
}

/** append_line in lib/utils.sh: adds a newline first when the file lacks one. */
export function appendLine(text: string, line: string): string {
  const sep = text.length > 0 && !text.endsWith("\n") ? "\n" : ""
  return text + sep + line + "\n"
}

/** add_mod_to_file: uncomment the ID, or append it when the file does not mention it. */
export function addId(text: string, id: string): string {
  const lines = text.split("\n")
  if (!lines.some((l) => anyLine(id).test(l))) return appendLine(text, id)
  const commented = new RegExp(`^\\s*#\\s*${escape(id)}\\s*$`)
  return lines.map((l) => (commented.test(l) ? id : l)).join("\n")
}

/** remove_mod_from_file: comment the ID out ("# ID"). */
export function commentId(text: string, id: string): string {
  const active = new RegExp(`^\\s*${escape(id)}\\s*$`)
  return text.split("\n").map((l) => (active.test(l) ? `# ${id}` : l)).join("\n")
}

/** delete_mod_from_file: drop every line with the ID (any number of "#"), like sed "/.../d". */
export function deleteId(text: string, id: string): string {
  const line = new RegExp(`^\\s*#*\\s*${escape(id)}\\s*$`)
  const segments = text.match(/[^\n]*\n|[^\n]+$/g) ?? []
  return segments.filter((seg) => !line.test(seg.replace(/\n$/, ""))).join("")
}

/** move_line_up / move_line_down: swap the first line with the ID and its neighbour. */
export function moveId(text: string, id: string, direction: "up" | "down"): string {
  const lines = toLines(text)
  const index = lines.findIndex((l) => anyLine(id).test(l))
  if (index < 0) return text
  if (direction === "up") {
    if (index === 0) return text
    ;[lines[index - 1], lines[index]] = [lines[index], lines[index - 1]]
  } else {
    const newlines = (text.match(/\n/g) ?? []).length // wc -l
    if (index + 1 >= newlines) return text
    ;[lines[index], lines[index + 1]] = [lines[index + 1], lines[index]]
  }
  return fromLines(lines)
}

export type ModFilesText = { mods: string; server: string }

/** Enter in the Mod Manager: disabled -> client -> server -> both -> disabled. */
export function toggleType(files: ModFilesText, id: string, current: ModType): ModFilesText {
  switch (current) {
    case "disabled": return { mods: addId(files.mods, id), server: files.server }
    case "client": return { mods: commentId(files.mods, id), server: addId(files.server, id) }
    case "server": return { mods: addId(files.mods, id), server: addId(files.server, id) }
    case "both": return { mods: commentId(files.mods, id), server: commentId(files.server, id) }
  }
}

export function moveMod(files: ModFilesText, id: string, direction: "up" | "down"): ModFilesText {
  return { mods: moveId(files.mods, id, direction), server: moveId(files.server, id, direction) }
}

export function deleteMod(files: ModFilesText, id: string): ModFilesText {
  return { mods: deleteId(files.mods, id), server: deleteId(files.server, id) }
}

export function isListed(files: ModFilesText, id: string): boolean {
  const has = (text: string) => text.split("\n").some((l) => anyLine(id).test(l))
  return has(files.mods) || has(files.server)
}
