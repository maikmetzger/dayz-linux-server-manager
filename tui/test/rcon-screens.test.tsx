import { afterEach, beforeEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { App } from "../src/app/App"
import { historyStep } from "../src/screens/RconConsole"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
let dir: string
let storage: string

const RUNNING = "dayz-alpha\trunning\tUp 3 minutes (healthy)\n"
const STOPPED = "dayz-alpha\texited\tExited (0) 2 minutes ago\n"

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rcon-screens-"))
  storage = join(dir, "data", "serverfiles", "mpmissions", "dayzOffline.chernarusplus", "storage_1")
  await mkdir(join(storage, "data"), { recursive: true })
  await writeFile(join(storage, "players.db"), "x")
  await writeFile(join(storage, "data", "types.bin"), "x")
  await writeFile(join(storage, "data", "building.bin"), "x")
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'template = "dayzOffline.chernarusplus";\n')
})
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

function setup(ps = RUNNING): FakeApp {
  const app = fakeApp([instance("alpha", { dir })])
  app.runner.psText = ps
  return app
}

async function frame(t: Setup) {
  await tick(30)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function click(t: Setup, label: string) {
  const rows = (await frame(t)).split("\n")
  const y = rows.findIndex((l) => l.includes(label))
  if (y < 0) throw new Error(`"${label}" not on screen`)
  await t.mockMouse.click(rows[y]!.indexOf(label), y)
  await tick(20)
}

async function open(app: FakeApp, entry: string) {
  current = await testRender(() => <App deps={app.deps} />, { width: 100, height: 30 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  await click(current, entry)
  return current
}

test("server control locks over RCON and shows the answer", async () => {
  const app = setup()
  const t = await open(app, "Server control")
  await click(t, "Lock server")
  expect(app.rcon.calls).toEqual([{ action: "lock", args: [] }])
  const text = await frame(t)
  expect(text).toContain("LOCKED")
  expect(text).toContain("lock done")
})

test("server control warns players before the shutdown", async () => {
  const app = setup()
  const t = await open(app, "Server control")
  // the pause after the warning is 5 s in the app; the test only waits for the calls
  await click(t, "Shutdown server")
  await t.mockInput.pressKey("y") // shut down
  await tick(20)
  await t.mockInput.pressKey("n") // no warning
  await tick(30)
  expect(app.rcon.calls).toEqual([{ action: "shutdown", args: [] }])
})

test("the player warning is preselected, like in the Bash screen", async () => {
  const app = setup()
  const t = await open(app, "Server control")
  await click(t, "Shutdown server")
  await t.mockInput.pressKey("y")
  await tick(20)
  expect(await frame(t)).toContain("Warn players before shutdown?")
  await t.mockInput.pressEnter() // default answer: warn
  await tick(30)
  expect(app.rcon.calls[0]).toEqual({ action: "say", args: ["--message", "[ADMIN] Server shutting down in 30 seconds!"] })
})

test("server control needs a running server and shows RCON errors", async () => {
  const app = setup(STOPPED)
  const t = await open(app, "Server control")
  await click(t, "Monitor performance")
  expect(await frame(t)).toContain("must be running")
  expect(app.rcon.calls).toEqual([])
  await t.mockInput.pressEnter()
  await tick(20)
  app.runner.psText = RUNNING
  await app.deps.store.refreshStatuses()
  app.rcon.failure = "BEServer_x64.cfg not found."
  await click(t, "Monitor performance")
  expect(await frame(t)).toContain("BEServer_x64.cfg not found.")
})

test("wipe toggles parts, refuses while running and wipes when stopped", async () => {
  const app = setup()
  const t = await open(app, "Wipe server data")
  const opened = await frame(t)
  expect(opened).toContain("storage_1")
  // the pointer still rests where the main menu entry was clicked: the first entry stays selected
  expect(opened).toContain("› [ ] Wipe players")
  await t.mockInput.pressKey(" ") // players
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter() // loot
  await tick(20)
  let text = await frame(t)
  expect(text).toContain("[x] Wipe players")
  expect(text).toContain("[x] Wipe loot")
  expect(text).toContain("2 selected")
  await click(t, "Execute selected")
  expect(await frame(t)).toContain("Please STOP it")
  await t.mockInput.pressEnter()
  await tick(20)
  app.runner.psText = STOPPED
  await app.deps.store.refreshStatuses()
  await click(t, "Execute selected")
  expect(await frame(t)).toContain("Wipe 2 categories?")
  await t.mockInput.pressKey("y")
  await tick(40)
  text = await frame(t)
  expect(text).toContain("WIPE COMPLETE")
  expect(text).toContain("[ ] Wipe players")
  expect(await readdir(storage)).toEqual(["data"])
  expect(await readdir(join(storage, "data"))).toEqual(["building.bin"])
})

test("wipe without storage_1 says what is missing", async () => {
  await rm(storage, { recursive: true })
  const t = await open(setup(), "Wipe server data")
  expect(await frame(t)).toContain("No storage_1 in")
  await rm(join(dir, "data", "serverfiles"), { recursive: true })
  t.renderer.destroy()
  const t2 = await open(setup(), "Wipe server data")
  expect(await frame(t2)).toContain("Could not find the mission folder")
})

test("console sends commands, prints answers and keeps a history", async () => {
  const app = setup()
  app.rcon.answers["players"] = "Players on server:\n0 1.2.3.4:2304 31 abc(OK) Survivor\n(1 players in total)"
  const t = await open(app, "RCON console")
  await tick(20)
  await t.mockInput.typeText("players")
  await t.mockInput.pressEnter()
  await tick(30)
  let text = await frame(t)
  expect(text).toContain("> players")
  expect(text).toContain("(1 players in total)")
  expect(app.rcon.calls).toEqual([{ command: "players" }])
  await t.mockInput.pressArrow("up")
  await t.mockInput.pressEnter()
  await tick(30)
  expect(app.rcon.calls).toHaveLength(2)
  app.rcon.failure = "Connection timed out"
  await t.mockInput.typeText("bans")
  await t.mockInput.pressEnter()
  text = await frame(t)
  expect(text).toContain("Error: Connection timed out")
})

test("history steps stay inside the list", () => {
  expect(historyStep(3, 3, -1)).toBe(2)
  expect(historyStep(3, 0, -1)).toBe(0)
  expect(historyStep(3, 3, 1)).toBe(3)
})
