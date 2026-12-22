// Both UIs edit the same mod lists: the TS functions must write exactly
// what the Bash functions in lib/mods.sh write.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { addId, commentId, deleteId, moveId } from "../src/domain/modlist"
import { bunRunner } from "../src/domain/process"

const ROOT = resolve(import.meta.dir, "..", "..")
let dir = ""

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dayz-parity-"))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function bash(fn: string, text: string, id: string): Promise<string> {
  const file = join(dir, "mods.txt")
  await writeFile(file, text)
  const call = fn.startsWith("move_line")
    ? `${fn} "$FILE" "^[[:space:]]*#\\?[[:space:]]*${id}[[:space:]]*$"`
    : `${fn} "${id}" "$FILE"`
  const script = `export HOME="${dir}"; source "${ROOT}/lib/utils.sh"; source "${ROOT}/lib/mods.sh"; ${call}`
  const res = await bunRunner.run(["bash", "-c", script], { env: { FILE: file } })
  if (res.code !== 0) throw new Error(res.stderr)
  return readFile(file, "utf8")
}

const TEXTS = [
  "",
  "111\n",
  "111",
  "111\n222\n333\n",
  "# 111\n222\n",
  "  111  \n#222\n# 333\n",
  "111\n\n222\n# comment\n333",
  "222\n111\n111\n",
  "##111\n111\n",
]
const IDS = ["111", "222", "333", "999"]

const cases: [string, (t: string, id: string) => string][] = [
  ["add_mod_to_file", addId],
  ["remove_mod_from_file", commentId],
  ["delete_mod_from_file", deleteId],
  ["move_line_up", (t, id) => moveId(t, id, "up")],
  ["move_line_down", (t, id) => moveId(t, id, "down")],
]

describe.each(cases)("%s", (fn, tsFn) => {
  test.each(TEXTS)("text %j", async (text) => {
    for (const id of IDS) {
      expect({ id, out: tsFn(text, id) }).toEqual({ id, out: await bash(fn, text, id) })
    }
  })
})
