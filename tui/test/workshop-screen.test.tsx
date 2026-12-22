import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testRender } from "@opentui/solid"
import { App } from "../src/app/App"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"
import { BBP, CF, EXP, RULES, steamAnswers, TRADER } from "./support/steam-fixture"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
let dir = ""

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "workshop-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await writeFile(join(dir, "data", "config", "mods.txt"), `${TRADER}\n`)
  await writeFile(join(dir, "rules.json"), RULES)
})
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

const modsTxt = () => readFile(join(dir, "data", "config", "mods.txt"), "utf8")

function setup(calls: string[][] = []): FakeApp {
  const app = fakeApp([instance("alpha", { dir })], undefined, { rulesFile: join(dir, "rules.json") })
  app.runner.answer = steamAnswers(calls)
  return app
}

async function frame(t: Setup) {
  await tick(40)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function open(app: FakeApp) {
  current = await testRender(() => <App deps={app.deps} />, { width: 120, height: 34 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  const rows = (await frame(current)).split("\n")
  const y = rows.findIndex((l) => l.includes("Workshop"))
  await current.mockMouse.click(rows[y]!.indexOf("Workshop"), y)
  await tick(60)
  return current
}

test("lists the results with rating, state from the list and the rules", async () => {
  const t = await open(setup())
  const text = await frame(t)
  expect(text).toContain("STEAM WORKSHOP")
  expect(text).toContain('title "DayZ" · Subscribers (most) · page 1')
  expect(text).toMatch(/Community Framework\s+★★★★☆\s+900\.000\s+12\.5 MB\s+2025-01-01\s+framework/)
  expect(text).toMatch(/DayZ-Expansion.*conflicts/)
  expect(text).toMatch(/Trader.*in list/)
  expect(text).toContain("Community Framework by Someone · needs nothing")
})

test("search, sort and pages send the right query", async () => {
  const calls: string[][] = []
  const t = await open(setup(calls))
  await t.mockInput.pressKey("/")
  await tick(20)
  for (let i = 0; i < 4; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("base")
  await t.mockInput.pressEnter()
  let text = await frame(t)
  expect(text).toContain('title "base"')
  expect(text).toContain("BaseBuildingPlus")
  expect(text).not.toContain("Trader")
  expect(calls.at(-1)).toContain("--clear")
  await t.mockInput.pressKey("s")
  await tick(20)
  await t.mockInput.pressKey("4") // Newest first
  expect(await frame(t)).toContain("Newest first")
  expect(calls.at(-1)?.slice(0, 4)).toEqual(["--search", "base", "--sort", "newestfirst"])
  await t.mockInput.pressArrow("right")
  expect(await frame(t)).toContain("page 2")
  await t.mockInput.pressKey("m")
  expect(await frame(t)).toContain('author "base"')
  await t.mockInput.pressKey("c")
  expect(await frame(t)).toContain('title "DayZ" · Subscribers (most) · page 1')
})

test("enter adds the mod and what it needs, frameworks on top when wanted", async () => {
  const app = setup()
  const t = await open(app)
  await t.mockInput.pressArrow("down") // BaseBuildingPlus
  await t.mockInput.pressEnter()
  await tick(40)
  expect(await frame(t)).toContain("BaseBuildingPlus needs other mods. Add 2 mods: Community")
  await t.mockInput.pressEnter() // Add (default yes)
  await tick(40)
  expect(await frame(t)).toContain("Move the frameworks (Community Framework) to the top")
  await t.mockInput.pressEnter()
  await tick(60)
  expect(await modsTxt()).toBe(`${CF}\n${TRADER}\n${BBP}\n`)
  const text = await frame(t)
  expect(text).toContain("2 mods in the list. Sync them in the Mod")
  expect(text).toMatch(/BaseBuildingPlus.*in list/)
})

test("a listed mod is not added twice", async () => {
  const app = setup()
  const t = await open(app)
  await t.mockInput.pressKey("END") // Trader
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("Trader is already in your list.")
  expect(await modsTxt()).toBe(`${TRADER}\n`)
})

test("o shows the details; Enter there adds, esc comes back", async () => {
  const app = setup()
  const t = await open(app)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressArrow("down") // DayZ-Expansion
  await t.mockInput.pressKey("o")
  let text = await frame(t)
  expect(text).toContain("DESCRIPTION")
  expect(text).toContain("DayZ-Expansion does things.")
  expect(text).toContain("Features")
  expect(text).toContain(`?id=${EXP}`)
  expect(text).toMatch(/ENTER\s+add to list/)
  await t.mockInput.pressEscape()
  text = await frame(t)
  expect(text).toContain("STEAM WORKSHOP")
  await t.mockInput.pressKey("o")
  await tick(40)
  await t.mockInput.pressEnter()
  await tick(40)
  expect(await frame(t)).toContain("Add DayZ-Expansion to the mod list?")
})

test("Steam errors show in the panel and r tries again", async () => {
  const app = setup()
  app.runner.answer = undefined
  app.runner.python["workshop_search.py"] = { code: 1, stdout: "", stderr: "Search Error: no network\n" }
  const t = await open(app)
  expect(await frame(t)).toContain("Steam did not answer: Search Error: no network. r tries again.")
  app.runner.answer = steamAnswers()
  await t.mockInput.pressKey("r")
  expect(await frame(t)).toContain("Community Framework")
})
