// The field tables of the settings editor must fit together: a key without a
// memo or with a broken rule shows up without help or cannot be edited.
import { expect, test } from "bun:test"
import { checkValue, parseRule } from "../src/domain/settings"
import { BESERVER, RCON_ACCESS, SERVERDZ, type SettingsFile } from "../src/domain/settingsFields"

const keysOf = (file: SettingsFile) => file.categories.flatMap((c) => c.keys)

test.each([SERVERDZ, BESERVER])("$file: every key once, with a memo", (file) => {
  const keys = keysOf(file)
  expect(new Set(keys).size).toBe(keys.length)
  expect(keys.filter((k) => !file.memos[k])).toEqual([])
})

test("defaults fit their own rule", () => {
  const wrong = keysOf(SERVERDZ).filter((k) => SERVERDZ.defaults[k] && checkValue(SERVERDZ, k, SERVERDZ.defaults[k]!))
  expect(wrong).toEqual([])
  for (const rule of Object.values({ ...SERVERDZ.rules, ...BESERVER.rules })) {
    const parsed = parseRule(rule)
    if (parsed.type === "enum") expect(parsed.values.length).toBeGreaterThan(1)
  }
})

test("the RCON table starts with the access row", () => {
  expect(keysOf(BESERVER)[0]).toBe(RCON_ACCESS)
})
