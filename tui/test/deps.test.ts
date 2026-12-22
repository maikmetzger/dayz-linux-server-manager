import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { dependencyWarning, parseRulesDependencies, reverseDependency } from "../src/domain/deps"
import { bunRunner } from "../src/domain/process"

const ROOT = resolve(import.meta.dir, "..", "..")
const CF = "1559212036", COT = "1564026768", DABS = "2411613529", CORE = "2116151222", MARKET = "2116153160"
const RULES = { dependencies: { "777": ["888"], "555": [CF] } }
let dir = ""

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dayz-deps-"))
  await writeFile(join(dir, "workshop_rules.json"), JSON.stringify(RULES))
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function bashWarning(id: string, ids: string[]): Promise<string> {
  const libs = ["colors", "utils", "docker", "stack", "mods"].map((l) => `source "${ROOT}/lib/${l}.sh"`).join("; ")
  const script = `${libs}; check_mod_dependencies "$@" || true`
  const res = await bunRunner.run(["bash", "-c", script, "bash", id, ...ids], { env: { HOME: dir, DAYZ_MANAGER_DATA: dir } })
  return res.stdout.trim()
}

const ORDERS: [string, string[]][] = [
  [COT, [CF, COT]],
  [COT, [COT, CF]],
  [COT, [COT]],
  [CORE, [CF, DABS, CORE]],
  [CORE, [CF, CORE, DABS]],
  [CORE, [DABS, CORE]],
  [MARKET, [CF, DABS, CORE, MARKET]],
  [MARKET, [MARKET, CF, DABS, CORE]],
  ["777", ["888", "777"]],
  ["777", ["777", "888"]],
  ["777", ["777"]],
  ["555", ["555", CF]],
  ["123", ["123"]],
  ["123", []],
]

test.each(ORDERS)("warning for %s in %j matches bash", async (id, ids) => {
  expect(dependencyWarning(id, ids, RULES.dependencies)).toBe(await bashWarning(id, ids))
})

test("reverse dependency blocks removing a framework", () => {
  expect(reverseDependency(CF, [CF, COT])).toBe(COT)
  expect(reverseDependency(CF, [CF])).toBeNull()
  expect(reverseDependency(COT, [CF, COT])).toBeNull()
})

test("rules file parsing tolerates garbage", () => {
  expect(parseRulesDependencies("{")).toEqual({})
  expect(parseRulesDependencies('{"dependencies": {"1": ["2"]}}')).toEqual({ "1": ["2"] })
})

test("the parity cases really produce warnings", () => {
  expect(dependencyWarning("777", ["777", "888"], RULES.dependencies)).toBe("Order: 888 must be ABOVE")
  expect(dependencyWarning(CORE, [DABS, CORE])).toBe("Missing dependency: CF (1559212036)")
  expect(dependencyWarning(COT, [COT, CF])).toBe("Wrong Order! Must be below CF")
})
