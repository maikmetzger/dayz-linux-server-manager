import { afterEach, beforeEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { App } from "../src/app/App"
import { bunRunner } from "../src/domain/process"
import { fakeApp, instance, tick, type FakeApp, settledFrame, waitFrame } from "./fakes"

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

const ROOT = join(import.meta.dir, "..", "..")

/** The real lib/config_parser.py and install-dayz-docker.sh answer; everything else stays fake. */
function setup(hostNetwork = true): FakeApp {
  const app = fakeApp([instance("alpha", { dir, hostNetwork })])
  const run = app.runner.run.bind(app.runner)
  app.runner.run = async (cmd, opts) => {
    if (cmd[1]?.endsWith("config_parser.py")) return bunRunner.run([cmd[0]!, join(ROOT, "lib", "config_parser.py"), ...cmd.slice(2)], opts)
    if (cmd[1]?.endsWith("install-dayz-docker.sh")) {
      return bunRunner.run([cmd[0]!, join(ROOT, "install-dayz-docker.sh"), ...cmd.slice(2)],
        { ...opts, env: { ...opts?.env, DAYZ_MANAGER: "1", DAYZ_SERVERS_ROOT: dirname(dir) } })
    }
    return run(cmd, opts)
  }
  return app
}

/** The frame once WANT is shown, or once it settled when no WANT is given. */
async function frame(t: Setup, want?: string) {
  return want ? waitFrame(t, (text) => text.includes(want)) : settledFrame(t, 40)
}

async function open(app: FakeApp, entry: string) {
  current = await testRender(() => <App deps={app.deps} />, { width: 130, height: 32 })
  await frame(current, "INSTANCES")
  await current.mockInput.pressEnter()
  const rows = (await frame(current, entry)).split("\n")
  const y = rows.findIndex((l) => l.includes(entry))
  await current.mockMouse.click(rows[y]!.indexOf(entry), y)
  await waitFrame(current, (text) => /hostname|RConPort|Config not found/.test(text)) // the file is read through Python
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
  expect(await frame(t, "EDIT MAXPLAYERS")).toContain("EDIT MAXPLAYERS")
  for (let i = 0; i < 2; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("500")
  await t.mockInput.pressEnter()
  expect(await frame(t, "Between 1 and 127.")).toContain("Between 1 and 127.")
  for (let i = 0; i < 3; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("40")
  await t.mockInput.pressEnter()
  const text = await waitFrame(t, (f) => f.includes("SAVED") && /maxPlayers\s+40/.test(f))
  expect(await readFile(cfg(), "utf8")).toContain("maxPlayers = 40;")
  expect(await readFile(`${cfg()}.bak`, "utf8")).toContain("maxPlayers = 60;")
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
  await t.mockInput.pressArrow("down") // below the access row
  await tick(20)
  await t.mockInput.pressEnter() // RConPassword
  await frame(t, "EDIT RCONPASSWORD")
  await t.mockInput.typeText("n3wpass")
  text = await frame(t)
  expect(text).toContain("•••••••")
  expect(text).not.toContain("n3wpass")
  await t.mockInput.pressEnter()
  await frame(t, "SAVED")
  expect(await readFile(be(), "utf8")).toBe("RConPassword n3wpass\nRConPort 2305\nRestrictRCon 1\n")
  await t.mockInput.pressEscape()
  expect(await frame(t, "Server settings")).toContain("Server settings") // back in the main menu
})

test("rcon access: opened and closed again, the published port follows in bridge mode", async () => {
  const compose = join(dir, "docker-compose.yml")
  await writeFile(join(dir, ".dayz-instance"), "INSTANCE_NAME=alpha\nDZ_PORT=2302\nDZ_QUERY_PORT=27016\n")
  await writeFile(compose, 'services:\n  dayz:\n    ports:\n      - "2302:2302/udp"\n')
  await writeFile(be(), "RConPassword secret\nRConPort 2305\nRConIP 127.0.0.1\n")
  const t = await open(setup(false), "RCON settings")
  expect(await frame(t, "manager only")).toMatch(/Access\s+manager only/)
  await t.mockInput.pressEnter()
  await frame(t, "OPEN RCON FOR EXTERNAL TOOLS")
  await t.mockInput.pressKey("y")
  await waitFrame(t, (f) => /Access\s+external tools/.test(f))
  expect(await readFile(be(), "utf8")).toBe("RConPassword secret\nRConPort 2305\n")
  expect(await readFile(compose, "utf8")).toContain('"2305:2305/udp"')
  // a new port is published too
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressArrow("down")
  await tick(20)
  await t.mockInput.pressEnter()
  await frame(t, "EDIT RCONPORT")
  for (let i = 0; i < 4; i++) await t.mockInput.pressBackspace()
  await t.mockInput.typeText("2400")
  await t.mockInput.pressEnter()
  await waitFrame(t, (f) => /RConPort\s+2400/.test(f))
  expect(await readFile(compose, "utf8")).toContain('"2400:2400/udp"')
  await t.mockInput.pressArrow("up")
  await t.mockInput.pressArrow("up")
  await tick(20)
  await t.mockInput.pressEnter()
  await frame(t, "CLOSE RCON")
  await t.mockInput.pressKey("y")
  await waitFrame(t, (f) => /Access\s+manager only/.test(f))
  expect(await readFile(be(), "utf8")).toBe("RConPassword secret\nRConPort 2400\nRConIP 127.0.0.1\n")
  expect(await readFile(compose, "utf8")).not.toContain("2400")
})

test("rcon access: a failure is shown and changes nothing", async () => {
  const t = await open(setup(), "RCON settings") // no instance marker: the script refuses
  await frame(t, "external tools")
  await t.mockInput.pressEnter()
  await frame(t, "CLOSE RCON")
  await t.mockInput.pressKey("y")
  expect(await frame(t, "COULD NOT SWITCH RCON ACCESS")).toContain("No instance")
  expect(await readFile(be(), "utf8")).not.toContain("RConIP")
})

test("a missing file says which one", async () => {
  await rm(be())
  const t = await open(setup(), "RCON settings")
  expect(await frame(t, "Config not found")).toContain("Config not found")
})
