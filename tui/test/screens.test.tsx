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

test("classic entries open the Bash screen for this instance", async () => {
  const app = twoInstances()
  const t = await start(app)
  await t.mockInput.pressEnter()
  await tick(20)
  for (let i = 0; i < 4; i++) await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter()
  await tick(20)
  expect(app.legacy).toEqual([{ action: "workshop", instance: "alpha" }])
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
  expect(await frame(t)).toContain("No instances yet. Press i to create one.")
})
