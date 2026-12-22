import { afterEach, beforeEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { App } from "../src/app/App"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
let dir: string
const profile = () => join(dir, "data", "profile")

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "mod-configs-"))
  for (const d of ["VPPAdminTools/Permissions", "Expansion/Settings", "storage_1", "DataCache", "users"]) {
    await mkdir(join(profile(), d), { recursive: true })
  }
  await writeFile(join(profile(), "VPPAdminTools", "Permissions", "credentials.txt"), "x")
  await writeFile(join(profile(), "Expansion", "Settings", "GeneralSettings.json"), "{}")
  await writeFile(join(profile(), "server_console.log"), "log")
})
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

async function frame(t: Setup) {
  await tick(40)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function open(app: FakeApp) {
  current = await testRender(() => <App deps={app.deps} />, { width: 110, height: 30 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  const rows = (await frame(current)).split("\n")
  const y = rows.findIndex((l) => l.includes("Mod configs"))
  await current.mockMouse.click(rows[y]!.indexOf("Mod configs"), y)
  return current
}

test("top level lists the mod folders only, without storage, cache and users", async () => {
  const t = await open(fakeApp([instance("alpha", { dir })]))
  const text = await frame(t)
  expect(text).toContain("VPPAdminTools/")
  expect(text).toContain("Expansion/")
  expect(text).not.toContain("storage_1")
  expect(text).not.toContain("DataCache")
  expect(text).not.toContain("users/")
  expect(text).not.toContain("server_console.log")
})

test("inside a mod folder Enter edits the file in nano with a backup first", async () => {
  const app = fakeApp([instance("alpha", { dir })])
  const t = await open(app)
  await t.mockInput.pressEnter() // Expansion/
  await tick(30)
  await t.mockInput.pressArrow("down") // ../ -> Settings/
  await tick(20)
  await t.mockInput.pressEnter()
  await tick(30)
  await t.mockInput.pressArrow("down")
  await tick(20)
  expect(await frame(t)).toContain("GeneralSettings.json")
  await t.mockInput.pressEnter()
  await tick(40)
  const file = join(profile(), "Expansion", "Settings", "GeneralSettings.json")
  expect(app.terminal).toEqual([["nano", file]])
  expect(await readdir(join(profile(), "Expansion", "Settings"))).toContain("GeneralSettings.json.bak")
})

test("q goes back to the main menu", async () => {
  const t = await open(fakeApp([instance("alpha", { dir })]))
  await t.mockInput.pressKey("q")
  expect(await frame(t)).toContain("Server settings")
})
