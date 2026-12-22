import { afterEach, beforeEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { App } from "../src/app/App"
import { fakeApp, instance, tick, type FakeApp } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
let dir: string
const SEP = "\x1f"
const ID = "76561198012345678"

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "admin-tools-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await mkdir(join(dir, "data", "profile", "VPPAdminTools", "Permissions", "SuperAdmins"), { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'maxPlayers = 40;\npasswordAdmin = "";\n')
  await writeFile(join(dir, "data", "config", "mods.txt"), "1828439124\n")
  await writeFile(join(dir, "data", "profile", "VPPAdminTools", "Permissions", "SuperAdmins", "SuperAdmins.txt"), `${ID}\n`)
})
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

function setup(): FakeApp {
  const app = fakeApp([instance("alpha", { dir })])
  app.runner.psText = "dayz-alpha\trunning\tUp 3 minutes (healthy)\n"
  app.rcon.playerList = [{ id: 0, name: "Survivor", ping: 31, guid: "abc", ip: "1.2.3.4", status: "OK" }]
  app.runner.python["player_manager.py"] = {
    code: 0, stderr: "",
    stdout: ["0", "Survivor", "31", "abc", "65", "2026-12-22 10:00"].join(SEP) + "\n"
      + ["1", "Bambi", "220", "", "0", "?"].join(SEP) + "\n",
  }
  app.runner.python["ban_manager.py"] = {
    code: 0, stderr: "",
    stdout: ["g1", "Griefer", "Base raiding", "120", "2026-12-22T10:00:00Z", "2026-12-22T12:00:00Z"].join(SEP) + "\n",
  }
  app.steamProfiles[ID] = "AdminDude"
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

async function open(app: FakeApp) {
  current = await testRender(() => <App deps={app.deps} />, { width: 110, height: 30 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  await click(current, "Admin tools")
  return current
}

test("players: table from RCON and the session rows, lobby players marked", async () => {
  const app = setup()
  const t = await open(app)
  const text = await frame(t)
  expect(text).toContain("online 2 / 40")
  expect(text).toContain("Survivor")
  expect(text).toContain("1h05m")
  expect(text).toContain("lobby")
  const sync = app.runner.calls.find((c) => c.cmd[1]?.endsWith("player_manager.py"))!
  expect(sync.cmd).toContain("sync")
  expect(JSON.parse(sync.opts!.stdin!).players[0].name).toBe("Survivor")
})

test("players: kick asks first, ban walks duration, reason and confirmation", async () => {
  const app = setup()
  const t = await open(app)
  await t.mockInput.pressKey("k")
  expect(await frame(t)).toContain("Kick 'Survivor' from server?")
  await t.mockInput.pressKey("y")
  await tick(30)
  expect(app.rcon.calls.at(-2)).toEqual({ action: "kick", args: ["--player-name", "Survivor"] })
  expect(await frame(t)).toContain("KICK SENT")

  await t.mockInput.pressKey("b")
  await tick(30)
  await t.mockInput.pressEnter() // duration: perm (prefilled)
  await tick(30)
  await t.mockInput.typeText("Cheating")
  await t.mockInput.pressEnter()
  await tick(20)
  expect(await frame(t)).toContain("Ban 'Survivor' for permanent?")
  await t.mockInput.pressEnter() // preselected: ban
  await tick(40)
  const exec = app.runner.calls.find((c) => c.cmd[1] === "exec" && c.cmd.includes("sh"))!
  expect(exec.cmd.slice(-2)).toEqual(["abc -1", "/dayz/serverfiles/battleye/bans.txt"])
  const record = app.runner.calls.find((c) => c.cmd[1]?.endsWith("ban_manager.py") && c.cmd.includes("add"))!
  expect(record.cmd).toEqual(expect.arrayContaining(["--reason", "Cheating", "--duration", "perm"]))
  expect(await frame(t)).toContain("BANNED")
})

test("players: a stopped server says so instead of an empty list", async () => {
  const app = setup()
  app.runner.psText = "dayz-alpha\texited\tExited (0)\n"
  const t = await open(app)
  expect(await frame(t)).toContain("Error: The server is not running.")
  expect(app.rcon.calls).toEqual([])
})

test("ban list: rows from bans.json, unban removes the GUID line", async () => {
  const app = setup()
  const t = await open(app)
  await t.mockInput.pressKey("2")
  let text = await frame(t)
  expect(text).toContain("Griefer")
  expect(text).toContain("Base raiding")
  expect(text).toContain("2026-12-22 12:00")
  await t.mockInput.pressKey("u")
  expect(await frame(t)).toContain("Unban 'Griefer'?")
  await t.mockInput.pressKey("y")
  await tick(40)
  const exec = app.runner.calls.find((c) => c.cmd[1] === "exec" && c.cmd.includes("sh"))!
  expect(exec.cmd.slice(-2)).toEqual(["g1", "/dayz/serverfiles/battleye/bans.txt"])
  text = await frame(t)
  expect(text).toContain("UNBANNED")
})

test("passwords: tools with admin counts, Steam names, hidden password input", async () => {
  const app = setup()
  app.runner.python["config_parser.py"] = { code: 0, stdout: '{"status": "ok"}', stderr: "" }
  const t = await open(app)
  await t.mockInput.pressKey("3")
  let text = await frame(t)
  expect(text).toContain("VPPAdminTools")
  expect(text).toContain("1 admin")
  expect(text).toContain("DayZ admin password")
  expect(text).toContain("not set")
  await t.mockInput.pressEnter()
  text = await frame(t)
  expect(text).toContain(`Remove ${ID}`)
  expect(text).toContain("AdminDude")
  await t.mockInput.pressEscape()
  await tick(20)
  await click(t, "RCON password")
  await t.mockInput.typeText("s3cret")
  text = await frame(t)
  expect(text).toContain("••••••")
  expect(text).not.toContain("s3cret")
  await t.mockInput.pressEnter()
  await tick(40)
  expect(await readFile(join(dir, "data", "config", "BEServer_x64.cfg"), "utf8")).toBe("RConPassword s3cret\n")
  expect(await frame(t)).toContain("RCON PASSWORD UPDATED".slice(0, 13))
})
