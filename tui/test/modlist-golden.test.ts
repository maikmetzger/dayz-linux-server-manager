// What the edits of mods.txt must write, byte for byte. The expected texts in
// fixtures/modlist.json were recorded from the Bash menu before it was removed,
// so lists written by older versions keep their form.
import { expect, test } from "bun:test"
import cases from "./fixtures/modlist.json"
import { addId, commentId, deleteId, moveId } from "../src/domain/modlist"

const EDITS: Record<string, (text: string, id: string) => string> = {
  add: addId,
  comment: commentId,
  delete: deleteId,
  up: (text, id) => moveId(text, id, "up"),
  down: (text, id) => moveId(text, id, "down"),
}

test.each(Object.keys(EDITS))("%s writes the recorded text", (op) => {
  const own = cases.filter((c) => c[0] === op)
  expect(own).toHaveLength(36) // 9 texts, 4 IDs
  for (const [, text, id, out] of own) expect({ text, id, out: EDITS[op]!(text!, id!) }).toEqual({ text: text!, id: id!, out: out! })
})
