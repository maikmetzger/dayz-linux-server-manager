// The field tables of the new settings editor are a copy of the arrays in
// lib/config.sh. This test reads the Bash side and fails when they drift apart.
import { expect, test } from "bun:test"
import { join, resolve } from "node:path"
import { bunRunner } from "../src/domain/process"
import { BESERVER, SERVERDZ, type SettingsFile } from "../src/domain/settingsFields"

const ROOT = resolve(import.meta.dir, "..", "..")

async function bashTables(prefix: string) {
  const res = await bunRunner.run(["bash", join(import.meta.dir, "support", "dump-config-fields.sh"), ROOT, prefix])
  expect(res.code).toBe(0)
  const tables = { categories: [] as SettingsFile["categories"], defaults: {} as Record<string, string>,
    memos: {} as Record<string, string>, rules: {} as Record<string, string> }
  for (const line of res.stdout.split("\n").filter(Boolean)) {
    const [kind, a = "", b = "", c = ""] = line.split("\x1f")
    if (kind === "C") tables.categories.push({ id: a, label: b, keys: c.split(",") })
    if (kind === "D") tables.defaults[a] = b
    if (kind === "M") tables.memos[a] = b
    if (kind === "V") tables.rules[a] = b
  }
  return tables
}

for (const [prefix, file] of [["SERVERDZ", SERVERDZ], ["BESERVER", BESERVER]] as const) {
  test(`${file.file} tables match lib/config.sh`, async () => {
    const bash = await bashTables(prefix)
    expect(file.categories).toEqual(bash.categories)
    expect(file.defaults).toEqual(bash.defaults)
    expect(file.memos).toEqual(bash.memos)
    expect(file.rules).toEqual(bash.rules)
  })
}
