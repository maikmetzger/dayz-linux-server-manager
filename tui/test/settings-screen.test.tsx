import { afterEach, beforeEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { App } from "../src/app/App"
import { bunRunner } from "../src/domain/process"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
let dir: string
const cfg = () => join(dir, "data", "config", "serverDZ.cfg")
const be = () => join(dir, "data", "config", "BEServer_x64.cfg")

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "settings-screen-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await writeFile(cfg(), 'hostname = "Alpha";\nmaxPlayers = 60;\npassword = "";\npasswordAdmin = "adm";\n')
  await writeFile(be(), "RConPassword secret\nRConPort 2305\nRestrictRCon 1\n")
})
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

/** The real lib/config_parser.py answers; everything else stays fake. */
function setup(): FakeApp {
  const app = fakeApp([instance("alpha", { dir })])
  const run = app.runner.run.bind(app.runner)
  app.runner.run = async (cmd, opts) =>
    cmd[1]?.endsWith("config_parser.py")
      ? bunRunner.run([cmd[0]!, join(import.meta.dir, "..", "..", "lib", "config_parser.py"), ...cmd.slice(2)], opts)
      : run(cmd, opts)
  return app
}

async function frame(t: Setup) {
  await tick(40)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function open(app: FakeApp, entry: string) {
  current = await testRender(() => <App deps={app.deps} />, { width: 130, height: 32 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  const rows = (await frame(current)).split("\n")
  const y = rows.findIndex((l) => l.includes(entry))
  await current.mockMouse.click(rows[y]!.indexOf(entry), y)
  return current
}

test("server settings: categories on the left, the table of the chosen one on the right", async () => {
  const t = await open(setup(), "Server settings")
  const text = await frame(t)
  expect(text).toContain("CATEGORIES")
  expect(text).toContain("Network Batch")
  expect(text).toContain("hostname")
  expect(text).toContain("Alpha")
  expect(text).toContain("(empty)") // password
  expect(text).toContain("********") // passwordAdmin
  expect(text).not.toContain("adm ")
  expect(text).toContain("(not set)") // description
})

test("editing a value checks it, writes it and keeps a backup", async () => {
  const t = await open(setup(), "Server settings")
  await t.mockInput.pressEnter() // General -> table
  await tick(20)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressArrow("down") // maxPlayers
  await tick(20)
  await t.mockInput.pressEnter()
  await tick(20)
  expect(await frame(t)).toContain("EDIT MAXPLAYERS")
  for (let i = 0; i < 2; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("500")
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("Between 1 and 127.")
  for (let i = 0; i < 3; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("40")
  await t.mockInput.pressEnter()
  await tick(80)
  expect(await readFile(cfg(), "utf8")).toContain("maxPlayers = 40;")
  expect(await readFile(`${cfg()}.bak`, "utf8")).toContain("maxPlayers = 60;")
  const text = await frame(t)
  expect(text).toContain("SAVED")
  expect(text).toMatch(/maxPlayers\s+40/)
})

test("rcon settings: one table, password typed hidden", async () => {
  const t = await open(setup(), "RCON settings")
  let text = await frame(t)
  expect(text).not.toContain("CATEGORIES")
  expect(text).toContain("RConPort")
  expect(text).toContain("2305")
  expect(text).not.toContain("secret")
  await t.mockInput.pressEnter() // RConPassword
  await tick(20)
  await t.mockInput.typeText("n3wpass")
  text = await frame(t)
  expect(text).toContain("•••••••")
  expect(text).not.toContain("n3wpass")
  await t.mockInput.pressEnter()
  await tick(80)
  expect(await readFile(be(), "utf8")).toBe("RConPassword n3wpass\nRConPort 2305\nRestrictRCon 1\n")
  await t.mockInput.pressEscape()
  await tick(30)
  expect(await frame(t)).toContain("Server settings") // back in the main menu
})

test("a missing file says which one", async () => {
  await rm(be())
  const t = await open(setup(), "RCON settings")
  expect(await frame(t)).toContain("Config not found")
})
