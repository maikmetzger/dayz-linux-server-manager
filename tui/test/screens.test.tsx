import { afterEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { App } from "../src/app/App"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined

const ALPHA_UP = "dayz-alpha\trunning\tUp 3 minutes (healthy)\n"
const ALPHA_DOWN = "dayz-alpha\texited\tExited (0) 1 minute ago\n"

async function start(app: FakeApp, width = 90, height = 30) {
  current = await testRender(() => <App deps={app.deps} />, { width, height })
  await tick(20)
  return current
}

async function frame(t: Setup) {
  await tick(20)
  await t.renderOnce()
  return t.captureCharFrame()
}

function twoInstances() {
  const app = fakeApp([instance("alpha"), instance("beta", { hostNetwork: false, port: "2402", queryPort: "27116" })], {
    mods: { mods: [], enabled: 4, needsSync: true, updateCount: 0 },
    hostname: "Alpha PvE",
  })
  app.runner.psText = ALPHA_UP + "dayz-beta\texited\tExited (0) 2 hours ago\n"
  return app
}

afterEach(() => {
  current?.renderer.destroy()
  current = undefined
})

test("instance list snapshot", async () => {
  const t = await start(twoInstances(), 80, 12)
  expect(await frame(t)).toMatchSnapshot()
})

test("status changes show up without a key press", async () => {
  const app = twoInstances()
  const t = await start(app)
  expect(await frame(t)).toMatch(/alpha\s+RUNNING/)
  app.runner.psText = ALPHA_DOWN
  app.runner.emit("dayz-alpha")
  expect(await frame(t)).toMatch(/alpha\s+STOPPED/)
})

test("main menu snapshot with sync flag and server name", async () => {
  const t = await start(twoInstances(), 90, 30)
  await t.mockInput.pressEnter()
  expect(await frame(t)).toMatchSnapshot()
})

test("start runs compose in the instance folder and shows its output", async () => {
  const app = twoInstances()
  app.runner.hold = true
  app.runner.composeOutput = ["Container dayz-beta  Started"]
  const t = await start(app)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter()
  await tick(20)
  await t.mockInput.pressEnter() // "Start server" is the first entry
  const busy = await frame(t)
  expect(busy).toContain("start...")
  app.runner.release()
  const done = await frame(t)
  expect(done).toContain("Container dayz-beta  Started")
  expect(done).toContain("Done: start")
  expect(app.runner.composeCalls().map((c) => c.opts?.cwd)).toEqual(["/servers/beta"])
})

test("stop on a stopped server explains instead of running compose", async () => {
  const app = twoInstances()
  const t = await start(app)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter()
  await tick(20)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("beta is not running.")
  expect(app.runner.composeCalls()).toHaveLength(0)
  await t.mockInput.pressEnter()
  expect(await frame(t)).not.toContain("is not running")
})

test("failed compose opens an error dialog with the output", async () => {
  const app = twoInstances()
  app.runner.composeResult = { code: 1, stdout: "", stderr: "" }
  app.runner.composeOutput = ["Error response from daemon: port is already allocated"]
  const t = await start(app)
  await t.mockInput.pressEnter()
  await tick(20)
  await t.mockInput.pressArrow("down") // Stop server (alpha runs)
  await t.mockInput.pressEnter()
  const text = await frame(t)
  expect(text).toContain("STOP FAILED")
  expect(text).toContain("port is already allocated")
})

test("every main menu entry has a native screen: none opens the Bash TUI", async () => {
  const app = twoInstances()
  const t = await start(app)
  await t.mockInput.pressEnter()
  await tick(20)
  for (let i = 0; i < 4; i++) await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter()
  await tick(20)
  expect(app.legacy).toEqual([])
  expect(await frame(t)).toContain("STEAM WORKSHOP")
  expect(await frame(t)).not.toContain("classic")
})

test("i opens the installer, Esc goes back, q quits", async () => {
  const app = twoInstances()
  const t = await start(app)
  await t.mockInput.pressKey("i")
  await tick(20)
  expect(app.legacy).toEqual([{ action: "install", instance: undefined }])
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("Start server")
  await t.mockInput.pressEscape()
  await tick(80)
  expect(await frame(t)).toContain("INSTANCES")
  await t.mockInput.pressKey("q")
  expect(app.quits).toBe(1)
})

test("an empty volume says how to start", async () => {
  const t = await start(fakeApp([]))
  expect(await frame(t)).toContain("No instances yet. Press n to create one.")
})

/** Row and column of the first match of text in the frame. */
function find(text: string, needle: string): { x: number; y: number } {
  const lines = text.split("\n")
  const y = lines.findIndex((line) => line.includes(needle))
  if (y < 0) throw new Error(`"${needle}" not on screen`)
  return { x: lines[y]!.indexOf(needle), y }
}

test("the mouse points at menu entries and clicks them", async () => {
  const app = twoInstances()
  const t = await start(app)
  const list = await frame(t)
  const alpha = find(list, "alpha")
  await t.mockMouse.click(alpha.x, alpha.y) // selected already: opens it
  const menu = await frame(t)
  const workshop = find(menu, "Workshop")
  await t.mockMouse.moveTo(workshop.x, workshop.y)
  expect(await frame(t)).toMatch(/›\s+Workshop/)
  await t.mockMouse.click(workshop.x, workshop.y)
  await tick(20)
  expect(await frame(t)).toContain("STEAM WORKSHOP")
})

test("a click on a key chip works like the key", async () => {
  const app = twoInstances()
  const t = await start(app)
  await t.mockInput.pressEnter()
  const menu = await frame(t)
  const esc = find(menu, "ESC")
  await t.mockMouse.click(esc.x + 1, esc.y)
  expect(await frame(t)).toContain("INSTANCES")
})

test("tall terminals show live cards; the stats stream ends with the screen", async () => {
  const app = twoInstances()
  const t = await start(app, 120, 34)
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("reading...")
  expect(app.runner.statsStreams()).toBe(1)
  app.runner.emitStats("\x1b[2J\x1b[H12.00%\t2.29GiB / 15.6GiB\t14.70%")
  app.runner.emitStats("30.00%\t2.31GiB / 15.6GiB\t14.80%")
  const text = await frame(t)
  expect(text).toContain("avg 21%")
  expect(text).toContain("of 15.6G")
  expect(text).toContain("UPTIME")
  expect(text).not.toContain("reading...")
  await t.mockInput.pressEscape()
  await frame(t)
  expect(app.runner.statsStreams()).toBe(0)
})

test("no stats stream while the server is stopped", async () => {
  const app = twoInstances()
  const t = await start(app, 120, 34)
  await t.mockInput.pressArrow("down") // beta is stopped
  await t.mockInput.pressEnter()
  expect(await frame(t)).toContain("server stopped")
  expect(app.runner.statsStreams()).toBe(0)
})

async function chooseEntry(t: Setup, label: string) {
  const text = await frame(t)
  const at = find(text, label)
  await t.mockMouse.click(at.x, at.y)
  await tick(30)
}

test("enter shell hands the terminal to docker exec, only while running", async () => {
  const app = twoInstances()
  const t = await start(app)
  await t.mockInput.pressEnter()
  await chooseEntry(t, "Enter shell")
  expect(app.terminal).toEqual([["docker", "exec", "-it", "dayz-alpha", "/bin/bash"]])
  app.runner.psText = ALPHA_DOWN
  app.runner.emit("dayz-alpha")
  await chooseEntry(t, "Enter shell")
  expect(await frame(t)).toContain("must be running to open a shell")
  expect(app.terminal).toHaveLength(1)
})

test("update server streams run.sh update-server into the output", async () => {
  const app = twoInstances()
  app.runner.execOutput = ["[update] steamcmd: app 223350 up to date"]
  const t = await start(app)
  await t.mockInput.pressEnter()
  await chooseEntry(t, "Update server")
  const text = await frame(t)
  expect(text).toContain("app 223350 up to date")
  expect(text).toContain("SERVER UPDATED")
  const exec = app.runner.calls.find((c) => c.cmd[1] === "exec")
  expect(exec?.cmd).toEqual(["docker", "exec", "dayz-alpha", "/dayz/run.sh", "update-server"])
})
