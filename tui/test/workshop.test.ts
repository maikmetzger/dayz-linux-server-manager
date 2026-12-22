import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { dateText, descriptionText, parseRules, ratingText, WorkshopService } from "../src/domain/workshop"
import { ModService } from "../src/domain/modservice"
import { PythonBridge } from "../src/domain/python"
import { FakeRunner } from "./fakes"
import { BBP, CF, EXP, ITEMS, RULES, steamAnswers, TRADER } from "./support/steam-fixture"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function service(calls: string[][] = [], rulesFile = "/nope/rules.json") {
  const runner = new FakeRunner()
  runner.answer = steamAnswers(calls)
  return new WorkshopService(new PythonBridge(runner, "/app/lib"), rulesFile)
}

test("search passes the query and sorts ascending subscribers locally", async () => {
  const calls: string[][] = []
  const ws = service(calls)
  const items = await ws.search({ text: "DayZ", sort: "mostsubscribed_asc", mode: "author", page: 2 }, 10, true)
  expect(items.map((i) => i.id)).toEqual([TRADER, BBP, EXP, CF])
  expect(calls[0]).toEqual(["--search", "DayZ", "--sort", "mostsubscribed", "--num", "10", "--page", "2", "--mode", "author", "--clear"])
})

test("details and chain; the chain lists dependencies first and updates the rules file", async () => {
  const calls: string[][] = []
  const ws = service(calls, "/data/rules.json")
  expect((await ws.details(BBP))?.name).toBe("BaseBuildingPlus")
  expect(await ws.details("42")).toBeNull()
  expect(await ws.chain(BBP)).toEqual([{ id: CF, name: "Community Framework" }, { id: BBP, name: "BaseBuildingPlus" }])
  expect(calls.at(-1)).toEqual(["--details", BBP, "--recursive", "--update-rules", "/data/rules.json"])
})

test("a failing script or bad JSON throws a readable error", async () => {
  const runner = new FakeRunner()
  runner.python["workshop_search.py"] = { code: 1, stdout: "", stderr: "Detail Error: timed out\n" }
  await expect(new WorkshopService(new PythonBridge(runner, "/lib"), "/r").details("1")).rejects.toThrow("timed out")
  runner.python["workshop_search.py"] = { code: 0, stdout: "<html>", stderr: "" }
  await expect(new WorkshopService(new PythonBridge(runner, "/lib"), "/r").details("1")).rejects.toThrow("no JSON")
})

test("parseRules, rating, date and description helpers", () => {
  const rules = parseRules(RULES)
  expect([...rules.frameworks]).toEqual([CF])
  expect([...rules.conflicts]).toEqual([EXP])
  expect(parseRules("{broken").frameworks.size).toBe(0)
  expect(ratingText(ITEMS[0]!)).toBe("★★★★☆")
  expect(ratingText({ id: "1", name: "x" })).toBe("-")
  expect(dateText(1735689600)).toBe("2025-01-01")
  expect(dateText(0)).toBe("-")
  expect(descriptionText({ id: "1", name: "x", description_clean: "a *bold* word\r\nnext" })).toBe("a bold word\nnext")
})

test("addMany puts frameworks on top, appends the rest and skips listed mods", async () => {
  const dir = await mkdtemp(join(tmpdir(), "addmany-"))
  dirs.push(dir)
  const config = join(dir, "data", "config")
  await mkdir(config, { recursive: true })
  await writeFile(join(config, "mods.txt"), `${TRADER}\n`)
  const mods = new ModService({ dir, python: new PythonBridge(new FakeRunner(), "/lib"), runner: new FakeRunner(),
    nameCacheFile: join(dir, "names"), rulesFile: join(dir, "rules"), fetch: async () => new Response("{}") } as never)
  expect(await mods.addMany([CF, BBP, TRADER], [CF])).toEqual([CF, BBP])
  expect(await readFile(join(config, "mods.txt"), "utf8")).toBe(`${CF}\n${TRADER}\n${BBP}\n`)
  expect(await Bun.file(join(config, ".needs_sync")).exists()).toBe(true)
  expect(await mods.addMany([CF])).toEqual([])
})
