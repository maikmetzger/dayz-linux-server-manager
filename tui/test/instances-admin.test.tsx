// Instance list: new instance form, rebuild and delete (the installer menu, native).
import { afterEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { App } from "../src/app/App"
import type { Instance } from "../src/domain/instances"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
const dirs: string[] = []
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function frame(t: Setup) {
  await tick(40)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function press(t: Setup, ...keys: string[]) {
  for (const key of keys) {
    if (key === "enter") await t.mockInput.pressEnter()
    else if (key === "down" || key === "up") await t.mockInput.pressArrow(key)
    else if (key === "esc") await t.mockInput.pressEscape()
    else await t.mockInput.pressKey(key)
    await tick(30)
  }
}

async function type(t: Setup, text: string) {
  await t.mockInput.typeText(text)
  await tick(20)
}

/** Instances live in a temp servers root, so delete only ever touches test folders. */
async function sandboxApp(names: string[]) {
  const root = await mkdtemp(join(tmpdir(), "servers-ui-"))
  dirs.push(root)
  const list: Instance[] = []
  for (const [i, name] of names.entries()) {
    const dir = join(root, name)
    await mkdir(join(dir, "data"), { recursive: true })
    await writeFile(join(dir, ".dayz-instance"), `INSTANCE_NAME=${name}\n`)
    list.push(instance(name, { dir, port: String(2302 + i * 100), queryPort: String(27016 + i) }))
  }
  const app = fakeApp(list)
  app.deps.paths.serversRoot = root
  current = await testRender(() => <App deps={app.deps} />, { width: 120, height: 34 })
  await tick(30)
  return { app, root, list, t: current }
}

const rowOf = (text: string, label: string) => text.split("\n").find((l) => l.includes(label)) ?? ""

test("n opens the form with free defaults; c runs the installer with the passwords in env", async () => {
  const { app, t } = await sandboxApp(["alpha"])
  await press(t, "n")
  let text = await frame(t)
  expect(text).toContain("NEW INSTANCE")
  expect(rowOf(text, "Name")).toContain("server1")
  expect(rowOf(text, "Game ports")).toContain("2402-2405 udp")
  expect(rowOf(text, "Query port")).toContain("27017")
  expect(rowOf(text, "Steam user")).toContain("required")
  expect(rowOf(text, "Admin password")).toContain("random, shown after the install")
  expect(text).toContain("2 to fill in")
  // c with missing fields points at the first one
  await press(t, "c")
  expect(await frame(t)).toContain("Steam user: DayZ servers need a Steam account")
  await press(t, "enter")
  // Steam user is selected now
  await press(t, "enter")
  await type(t, "anonymous")
  await press(t, "enter")
  expect(await frame(t)).toContain("Anonymous cannot download DayZ.")
  for (let i = 0; i < 9; i++) await t.mockInput.pressBackspace()
  await type(t, "dayzowner")
  await press(t, "enter", "down", "enter")
  await type(t, "hunter22")
  await press(t, "enter")
  text = await frame(t)
  expect(text).toContain("ready")
  expect(text).not.toContain("hunter22")
  await press(t, "v")
  expect(rowOf(await frame(t), "Steam password")).toContain("hunter22")
  await press(t, "c")
  expect(await frame(t)).toContain("Create server1 on ports 2402-2405 and 27017")
  await press(t, "enter")
  for (let i = 0; i < 30 && !app.runner.calls.some((c) => c.cmd[1]?.endsWith("install-dayz-docker.sh")); i++) await tick(20)
  const call = app.runner.calls.find((c) => c.cmd[1]?.endsWith("install-dayz-docker.sh"))!
  expect(call.cmd).toEqual(["bash", "/app/install-dayz-docker.sh", "--name", "server1", "--port", "2402", "--query-port", "27017",
    "--host-net", "--steam-user", "dayzowner"])
  expect(call.opts?.env?.DAYZ_STEAM_PASS).toBe("hunter22")
  expect(call.opts?.env?.DAYZ_ADMIN_PASS).toMatch(/^[A-Za-z0-9]{20}$/)
  text = await frame(t)
  expect(text).toContain("PASSWORDS")
  expect(text).toContain(`RCON: ${call.opts?.env?.DAYZ_RCON_PASS}`)
  await press(t, "enter", "enter")
  expect(await frame(t)).toContain("INSTANCES")
})

test("esc leaves the form without running anything", async () => {
  const { app, t } = await sandboxApp([])
  expect(await frame(t)).toContain("No instances yet. Press n to create one.")
  await press(t, "n", "esc")
  expect(await frame(t)).toContain("No instances yet.")
  expect(app.runner.calls.some((c) => c.cmd[0] === "bash")).toBe(false)
})

test("b rebuilds the image; a running instance asks whether to recreate it", async () => {
  const { app, t } = await sandboxApp(["alpha"])
  app.runner.psText = "dayz-alpha\trunning\tUp 2 hours (healthy)\n"
  await app.deps.store.refresh()
  await press(t, "b")
  expect(await frame(t)).toContain("Rebuild and recreate now")
  await press(t, "1")
  let text = ""
  for (let i = 0; i < 20 && !text.includes("Done."); i++) text = await frame(t)
  expect(text).toContain("REBUILD IMAGE · ALPHA")
  expect(app.runner.calls.find((c) => c.cmd.includes("--rebuild-image"))?.cmd)
    .toEqual(["bash", "/app/install-dayz-docker.sh", "--rebuild-image", "alpha", "--recreate"])
  await press(t, "enter")
  expect(await frame(t)).toContain("INSTANCES")
})

test("x deletes an instance only after its name is typed", async () => {
  const { app, t, list } = await sandboxApp(["alpha"])
  await press(t, "x")
  expect(await frame(t)).toContain("Delete alpha: the container")
  await press(t, "y")
  await type(t, "alph")
  await press(t, "enter")
  expect(await frame(t)).toContain("Type alpha exactly.")
  await press(t, "esc")
  expect(await stat(list[0]!.dir).then(() => true, () => false)).toBe(true)
  await press(t, "x", "y")
  await type(t, "alpha")
  await press(t, "enter")
  let text = ""
  for (let i = 0; i < 20 && !text.includes("Deleted alpha."); i++) text = await frame(t)
  expect(text).toContain("Deleted alpha.")
  expect(app.runner.calls.map((c) => c.cmd)).toContainEqual(["docker", "rm", "-f", "dayz-alpha"])
  expect(await stat(list[0]!.dir).then(() => true, () => false)).toBe(false)
})
