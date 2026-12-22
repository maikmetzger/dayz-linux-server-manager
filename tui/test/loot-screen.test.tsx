import { afterEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { readFile, rm } from "node:fs/promises"
import { join } from "node:path"
import { App } from "../src/app/App"
import { bunRunner } from "../src/domain/process"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"
import { lootInstance } from "./support/loot-fixture"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
const dirs: string[] = []
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const LIB = join(import.meta.dir, "..", "..", "lib")

/** The real lib/xml_parser.py answers; everything else stays fake. */
async function setup() {
  const f = await lootInstance()
  dirs.push(f.dir)
  const app = fakeApp([instance("alpha", { dir: f.dir })])
  const run = app.runner.run.bind(app.runner)
  app.runner.run = async (cmd, opts) =>
    cmd[1]?.endsWith("xml_parser.py") ? bunRunner.run([cmd[0]!, join(LIB, "xml_parser.py"), ...cmd.slice(2)], opts) : run(cmd, opts)
  return { ...f, app }
}

async function frame(t: Setup) {
  await tick(60)
  await t.renderOnce()
  return t.captureCharFrame()
}

/** Frame once it shows text; the real python3 takes a moment. */
async function until(t: Setup, text: string, timeout = 3000) {
  const start = Date.now()
  let last = ""
  while (Date.now() - start < timeout) {
    last = await frame(t)
    if (last.includes(text)) return last
  }
  return last
}

async function open(app: FakeApp) {
  current = await testRender(() => <App deps={app.deps} />, { width: 120, height: 34 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  const rows = (await frame(current)).split("\n")
  const y = rows.findIndex((l) => l.includes("Loot economy"))
  await current.mockMouse.click(rows[y]!.indexOf("Loot economy"), y)
  return current
}

async function press(t: Setup, ...keys: string[]) {
  for (const key of keys) {
    if (key === "enter") await t.mockInput.pressEnter()
    else if (key === "down" || key === "up") await t.mockInput.pressArrow(key)
    else if (key === "esc") await t.mockInput.pressEscape()
    else await t.mockInput.pressKey(key)
    await tick(40)
  }
}

test("lists the economy files with the modular loot entry first", async () => {
  const { app } = await setup()
  const t = await open(app)
  const text = await until(t, "cfggameplay.json")
  expect(text).toContain("Modular loot (CustomCE)")
  expect(text).toContain("Main economy (types.xml)")
  expect(text).toContain("Economy core (cfgeconomycore.xml)")
  expect(text).toContain("globals.xml")
  expect(text).toContain("cfggameplay.json")
})

test("modular loot opens natively, a non types file opens nano after a backup", async () => {
  const { app, mission } = await setup()
  const t = await open(app)
  await until(t, "cfggameplay.json")
  await press(t, "enter")
  expect(await frame(t)).toContain("MODULAR LOOT")
  await press(t, "q")
  expect(await frame(t)).toContain("ECONOMY FILES")
  expect(app.legacy).toEqual([])
  await press(t, "down", "down", "enter") // core
  const core = join(mission, "cfgeconomycore.xml")
  for (let i = 0; i < 50 && !app.terminal.length; i++) await tick(40)
  expect(app.terminal.at(-1)).toEqual(["nano", core])
  expect(await readFile(`${core}.bak`, "utf8")).toBe("<economycore/>\n")
})

test("types.xml opens the editor; filters narrow the list", async () => {
  const { app } = await setup()
  const t = await open(app)
  await until(t, "cfggameplay.json")
  await press(t, "down", "enter")
  let text = await until(t, "5 items")
  expect(text).toContain("TYPES.XML")
  expect(text).toContain("5 items")
  expect(text).toContain("AKM")
  expect(text).toContain("10 (10)")
  expect(text).toContain("category weapons")
  await press(t, "c")
  expect(await frame(t)).toContain("CATEGORY")
  await press(t, "2") // all, food, ...
  text = await until(t, "2 found")
  expect(text).toContain("2 found · category food")
  expect(text).not.toContain("AKM")
  await press(t, "x")
  expect(await until(t, "5 items")).toContain("5 items")
})

test("editing a value checks it, writes it and marks it as changed", async () => {
  const { app, types } = await setup()
  const t = await open(app)
  await until(t, "cfggameplay.json")
  await press(t, "down", "enter") // editor, AKM selected
  await until(t, "5 items")
  await press(t, "enter")
  expect(await frame(t)).toContain("EDIT AKM")
  await press(t, "2") // Min
  expect(await frame(t)).toContain("AKM: MIN")
  await t.mockInput.pressBackspace()
  await t.mockInput.typeText("20")
  await press(t, "enter")
  expect(await frame(t)).toContain("above nominal")
  for (let i = 0; i < 2; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("7")
  await press(t, "enter")
  const text = await until(t, "7 (5)")
  expect(await readFile(types, "utf8")).toMatch(/<type name="AKM">[\s\S]*?<min>7<\/min>/)
  expect(text).toContain("7 (5)")
  expect(text).toContain("SAVED")
})

test("esc leaves the editor, then the loot screen", async () => {
  const { app } = await setup()
  const t = await open(app)
  await until(t, "cfggameplay.json")
  await press(t, "down", "enter")
  await until(t, "5 items")
  await press(t, "esc")
  expect(await frame(t)).toContain("ECONOMY FILES")
  await press(t, "esc")
  expect(await frame(t)).toContain("Server settings")
})

test("a long types.xml only draws the visible window and End reaches the last item", async () => {
  const { app, types } = await setup()
  const many = Array.from({ length: 300 }, (_, i) =>
    `<type name="Item${String(i).padStart(3, "0")}"><nominal>1</nominal><min>0</min><lifetime>10</lifetime><restock>0</restock><category name="tools"/></type>`)
  await Bun.write(types, `<types>${many.join("")}</types>`)
  const t = await open(app)
  await until(t, "cfggameplay.json")
  await press(t, "down", "enter")
  let text = await until(t, "300 items")
  expect(text).toContain("Item000")
  expect(text).not.toContain("Item299")
  await t.mockInput.pressKey("END")
  text = await until(t, "300/300")
  expect(text).toContain("Item299")
  expect(text).not.toContain("Item000")
})
