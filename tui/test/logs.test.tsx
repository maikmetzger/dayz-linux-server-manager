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

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "logs-"))
  const profile = join(dir, "data", "profile")
  await mkdir(join(profile, "logs"), { recursive: true })
  await writeFile(join(profile, "DayZServer_x64.RPT"), "rpt")
  await writeFile(join(profile, "logs", "script.log"), "s")
})
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

function setup(): FakeApp {
  const app = fakeApp([instance("alpha", { dir })])
  app.runner.psText = "dayz-alpha\trunning\tUp 3 minutes (healthy)\n"
  app.runner.streamOutput["docker logs"] = ["Server started", "Warning: slow frame", "ERROR: script crashed"]
  app.runner.streamOutput["tail"] = ["line one of the RPT"]
  return app
}

async function frame(t: Setup) {
  await tick(30)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function openLogs(app: FakeApp) {
  current = await testRender(() => <App deps={app.deps} />, { width: 100, height: 30 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  const text = await frame(current)
  const y = text.split("\n").findIndex((l) => l.includes("View logs"))
  await current.mockMouse.click(text.split("\n")[y]!.indexOf("View logs"), y)
  return current
}

test("container log follows docker logs with stderr and filters", async () => {
  const app = setup()
  const t = await openLogs(app)
  const text = await frame(t)
  expect(text).toContain("ERROR: script crashed")
  expect(text).toContain("3 lines")
  const call = app.runner.calls.find((c) => c.cmd[1] === "logs")
  expect(call?.cmd).toEqual(["docker", "logs", "-f", "--tail=100", "dayz-alpha"])
  await t.mockInput.pressKey("/")
  await tick(10)
  await t.mockInput.typeText("warn")
  await t.mockInput.pressEnter()
  const filtered = await frame(t)
  expect(filtered).toContain('filter "warn"')
  expect(filtered).not.toContain("Server started")
})

test("files tab browses the profile and follows a file", async () => {
  const app = setup()
  const t = await openLogs(app)
  await t.mockInput.pressKey("2")
  let text = await frame(t)
  expect(text).toContain("logs/")
  expect(text).toContain("DayZServer_x64.RPT")
  await t.mockInput.pressEnter() // folders come first: into logs/
  text = await frame(t)
  expect(text).toContain("script.log")
  expect(text).toContain("profile/logs")
  await t.mockInput.pressArrow("down") // past ".."
  await t.mockInput.pressEnter()
  text = await frame(t)
  expect(text).toContain("line one of the RPT")
  expect(app.runner.calls.at(-1)?.cmd).toEqual(["tail", "-n", "200", "-F", join(dir, "data", "profile", "logs", "script.log")])
  await t.mockInput.pressEscape()
  await tick(20) // two Esc bytes in a row would read as Alt+Esc
  await t.mockInput.pressEscape() // up to the profile folder
  text = await frame(t)
  expect(text).toContain("DayZServer_x64.RPT")
  await tick(20)
  await t.mockInput.pressEscape() // leaves the screen
  expect(await frame(t)).toContain("ACTIONS")
})

test("edit keeps a .bak and hands the terminal to nano; new folder via choice", async () => {
  const app = setup()
  const t = await openLogs(app)
  await t.mockInput.pressKey("2")
  await frame(t)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressKey("e")
  await tick(30)
  const rpt = join(dir, "data", "profile", "DayZServer_x64.RPT")
  expect(app.terminal).toEqual([["nano", rpt]])
  expect(await readdir(join(dir, "data", "profile"))).toContain("DayZServer_x64.RPT.bak")
  await t.mockInput.pressKey("n")
  await tick(20)
  await t.mockInput.pressKey("2") // Folder
  await tick(20)
  await t.mockInput.typeText("backups")
  await t.mockInput.pressEnter()
  await tick(30)
  expect(await readdir(join(dir, "data", "profile"))).toContain("backups")
})

test("a failing file action shows an alert instead of ending the app", async () => {
  const app = setup()
  const t = await openLogs(app)
  await t.mockInput.pressKey("2")
  await frame(t)
  await t.mockInput.pressKey("n")
  await tick(20)
  await t.mockInput.pressKey("1") // File
  await tick(20)
  await t.mockInput.typeText("logs") // a folder of that name exists
  await t.mockInput.pressEnter()
  await tick(40)
  const text = await frame(t)
  expect(text).toContain("CREATE FAILED")
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("DayZServer_x64.RPT")
})
