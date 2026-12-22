import { expect, test } from "bun:test"
import { dependencyWarning, parseRulesDependencies, reverseDependency } from "../src/domain/deps"

const CF = "1559212036", COT = "1564026768", DABS = "2411613529", CORE = "2116151222", MARKET = "2116153160"
const RULES = { dependencies: { "777": ["888"], "555": [CF] } }

const ORDERS: [string, string[], string][] = [
  [COT, [CF, COT], ""],
  [COT, [COT, CF], "Wrong Order! Must be below CF"],
  [COT, [COT], "Missing dependency: CF (1559212036)"],
  [CORE, [CF, DABS, CORE], ""],
  [CORE, [CF, CORE, DABS], "Wrong Order! Must be below Dabs Framework"],
  [CORE, [DABS, CORE], "Missing dependency: CF (1559212036)"],
  [MARKET, [CF, DABS, CORE, MARKET], ""],
  [MARKET, [MARKET, CF, DABS, CORE], "Wrong Order! Must be below Expansion-Core"],
  ["777", ["888", "777"], ""],
  ["777", ["777", "888"], "Order: 888 must be ABOVE"],
  ["777", ["777"], "Missing: 888"],
  ["555", ["555", CF], "Order: 1559212036 must be ABOVE"],
  ["123", ["123"], ""],
  ["123", [], ""],
]

test.each(ORDERS)("warning for %s in %j", (id, ids, warning) => {
  expect(dependencyWarning(id, ids, RULES.dependencies)).toBe(warning)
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
