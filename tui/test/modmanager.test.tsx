// Mod Manager screen: real ModService on a temp instance folder, fake docker,
// fake lib/*.py answers and a fake Steam API.
import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { testRender } from "@opentui/solid"
import { App } from "../src/app/App"
import { fakeApp, instance, tick, type FakeApp, waitFrame } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
let dir = ""

const CF = "1559212036"
const VPP = "1708571078" // needs CF
const COT = "1564026768"
const EXP_BOOK = "2116157322" // needs Expansion-Core, which is missing

const ALPHA_UP = "dayz-alpha\trunning\tUp 3 minutes (healthy)\n"
const ALPHA_DOWN = "dayz-alpha\texited\tExited (0) 1 minute ago\n"

// mod_status.py: WS_DATE|SYNC_DATE|INSTALL_DATE|HAS_UPDATE|REASON per mod, in list order
const STATUS = [
  "2025-03-01 10:00|2025-03-01 10:05|x|0|",
  "2025-04-12 18:30|2025-02-01 09:00|x|1|U",
  "-|-|x|0|M",
  "2025-01-20 08:00|2025-01-20 08:10|x|0|D",
].join("\n")

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "modmanager-"))
  const config = join(dir, "data", "config")
  await mkdir(config, { recursive: true })
  await writeFile(join(config, "mods.txt"), `${CF}\n${VPP}\n# ${COT}\n${EXP_BOOK}\n`)
  await writeFile(join(config, "servermods.txt"), `${EXP_BOOK}\n`)
  await writeFile(join(dir, "names"), `${CF}|Community Framework\n${VPP}|VPPAdminTools\n${EXP_BOOK}|DayZ-Expansion-Book\n`)
})

afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  await rm(dir, { recursive: true, force: true })
})

function setup(running = true): FakeApp {
  const app = fakeApp([instance("alpha", { dir })], undefined, { nameCacheFile: join(dir, "names"), rulesFile: join(dir, "rules.json") })
  app.runner.psText = running ? ALPHA_UP : ALPHA_DOWN
  app.runner.python["mod_status.py"] = { code: 0, stdout: STATUS, stderr: "" }
  app.steamNames[COT] = "Community Online Tools"
  return app
}

const STABLE_MS = 300 // an action that waits for an answer (a dialog) stays busy: an unchanged frame is done too

/** No action running: the header shows "<action>..." while one is. */
const isIdle = (text: string) => !/\w\.\.\. /.test(text.split("\n")[0] ?? "") && !text.includes("Loading...")

/** The frame once WANT is shown, or without WANT once the screen is idle or settled. */
async function frame(t: Setup, want?: string) {
  return want ? waitFrame(t, (text) => text.includes(want)) : waitFrame(t, isIdle, STABLE_MS)
}

/** Instance list -> main menu -> Mod Manager (fourth entry), loaded and with the Steam names looked up. */
async function openMods(app: FakeApp, width = 110, height = 26) {
  current = await testRender(() => <App deps={app.deps} />, { width, height })
  await waitFrame(current, (text) => text.includes("INSTANCES"))
  await current.mockInput.pressEnter()
  await waitFrame(current, (text) => text.includes("Mod Manager"))
  for (let i = 0; i < 3; i++) await current.mockInput.pressArrow("down")
  await current.mockInput.pressEnter()
  await waitFrame(current, (text) => text.includes("listed") && isIdle(text) && !/Workshop \d{6,}/.test(text))
  return current
}

/** workshop_search.py --details answers with these mods. */
function steamKnows(app: FakeApp, ...mods: { id: string; name: string }[]) {
  app.runner.answer = (cmd) => {
    if (!cmd[1]?.endsWith("workshop_search.py")) return undefined
    const wanted = cmd[cmd.indexOf("--details") + 1]
    const found = mods.filter((m) => m.id === wanted).map((m) => ({ ...m, author: "Someone", size: "1.0 MB",
      subscribers_f: "1.234", updated: 1735689600, created: 1704067200, description_clean: `About ${m.name}`, dependencies: [] }))
    return { code: 0, stdout: JSON.stringify(found), stderr: "" }
  }
}

const modsTxt = () => readFile(join(dir, "data", "config", "mods.txt"), "utf8")
const serverTxt = () => readFile(join(dir, "data", "config", "servermods.txt"), "utf8")
const exists = (path: string) => Bun.file(join(dir, path)).exists()

test("mod manager snapshot", async () => {
  const t = await openMods(setup())
  expect(await frame(t)).toMatchSnapshot()
})

test("table shows types, dates, missing files and the warning of the selected mod", async () => {
  const t = await openMods(setup())
  const text = await frame(t)
  expect(text).toMatch(/client\s+Community Framework\s+1559212036\s+2025-03-01 10:00/)
  expect(text).toMatch(/off\s+Community Online Tools\s+1564026768\s+-\s+MISSING FILE/)
  expect(text).toMatch(/both\s+DayZ-Expansion-Book.*MISSING LINK/)
  expect(text).toContain("3 enabled · 4 listed")
  for (let i = 0; i < 3; i++) await t.mockInput.pressArrow("down")
  expect(await frame(t, "▲ Missing dependency: Expansion-Core")).toContain("▲ Missing dependency: Expansion-Core")
})

test("unknown names are looked up at Steam and cached", async () => {
  await openMods(setup())
  expect(await readFile(join(dir, "names"), "utf8")).toContain(`${COT}|Community Online Tools`)
})

test("Enter cycles the type and marks the list for sync", async () => {
  const t = await openMods(setup())
  expect(await frame(t)).not.toContain("SYNC NEEDED")
  await t.mockInput.pressEnter() // CF: client -> server
  const text = await frame(t)
  expect(text).toMatch(/server\s+Community Framework/)
  expect(text).toContain("SYNC NEEDED")
  expect(await modsTxt()).toBe(`# ${CF}\n${VPP}\n# ${COT}\n${EXP_BOOK}\n`)
  expect(await serverTxt()).toBe(`${EXP_BOOK}\n${CF}\n`)
  expect(await readFile(join(dir, "data", "config", ".pending_sync_mods"), "utf8")).toBe(`${CF}\n`)
})

test("d and u move the mod and the selection follows", async () => {
  const t = await openMods(setup())
  await t.mockInput.pressKey("d")
  await frame(t)
  expect(await modsTxt()).toBe(`${VPP}\n${CF}\n# ${COT}\n${EXP_BOOK}\n`)
  await t.mockInput.pressKey("d")
  await frame(t)
  expect(await modsTxt()).toBe(`${VPP}\n# ${COT}\n${CF}\n${EXP_BOOK}\n`)
  await t.mockInput.pressKey("u")
  await frame(t)
  expect(await modsTxt()).toBe(`${VPP}\n${CF}\n# ${COT}\n${EXP_BOOK}\n`)
  expect(await exists("data/config/.needs_sync")).toBe(true)
})

test("a asks for an ID, shows the Steam details and Enter adds the mod", async () => {
  const app = setup()
  steamKnows(app, { id: "123", name: "Workshop 123" })
  const t = await openMods(app)
  await t.mockInput.pressKey("a")
  await frame(t)
  await t.mockInput.typeText("12x")
  expect(await frame(t, "Digits only")).toContain("Digits only")
  await t.mockInput.pressKey("BACKSPACE")
  await t.mockInput.typeText("3")
  await t.mockInput.pressEnter()
  await frame(t)
  const text = await frame(t)
  expect(text).toContain("Workshop 123")
  expect(text).toContain("About Workshop 123")
  expect(text).toMatch(/ENTER\s+add to list/)
  expect(app.legacy).toEqual([])
  await t.mockInput.pressEnter()
  await frame(t)
  expect(await modsTxt()).toBe(`${CF}\n${VPP}\n# ${COT}\n${EXP_BOOK}\n123\n`)
  expect(await frame(t, "Added mod Workshop 123 as [Client].")).toContain("Added mod Workshop 123 as [Client].")
})

test("an added mod gets its name from Steam", async () => {
  const app = setup()
  steamKnows(app, { id: "555", name: "Base Building Plus" })
  app.steamNames["555"] = "Base Building Plus"
  const t = await openMods(app)
  await t.mockInput.pressKey("a")
  await frame(t)
  await t.mockInput.typeText("555")
  await t.mockInput.pressEnter()
  await frame(t)
  await t.mockInput.pressEnter()
  await frame(t)
  expect(await frame(t, "Added mod Base Building Plus as [Client].")).toContain("Added mod Base Building Plus as [Client].")
})

test("a with a listed ID says so and opens nothing", async () => {
  const app = setup()
  const t = await openMods(app)
  await t.mockInput.pressKey("a")
  await frame(t)
  await t.mockInput.typeText(VPP)
  await t.mockInput.pressEnter()
  expect(await frame(t, "Mod already in list: VPPAdminTools")).toContain("Mod already in list: VPPAdminTools")
  expect(app.legacy).toEqual([])
})

test("details screen closed without adding leaves the list alone", async () => {
  const app = setup()
  steamKnows(app, { id: "999", name: "Nine" })
  const t = await openMods(app)
  await t.mockInput.pressKey("a")
  await frame(t)
  await t.mockInput.typeText("999")
  await t.mockInput.pressEnter()
  await frame(t)
  expect(await frame(t, "About Nine")).toContain("About Nine")
  await t.mockInput.pressEscape()
  await frame(t)
  expect(await modsTxt()).not.toContain("999")
  expect(await frame(t, "Community Framework")).toContain("Community Framework") // back in the list
})

test("a mod Steam does not know says so", async () => {
  const app = setup()
  steamKnows(app)
  const t = await openMods(app)
  await t.mockInput.pressKey("a")
  await frame(t)
  await t.mockInput.typeText("777")
  await t.mockInput.pressEnter()
  await frame(t)
  const text = await frame(t)
  expect(text).toContain("Steam does not know mod 777.")
  expect(text).not.toContain("add to list")
})

test("r refuses a mod another enabled mod needs", async () => {
  const t = await openMods(setup())
  await t.mockInput.pressKey("r")
  // the dialog wraps the message: compare the text of its lines joined
  const dialog = (await frame(t)).split("\n").map((l) => l.slice(l.lastIndexOf("▎") + 1).trim()).join(" ")
  expect(dialog).toContain("Cannot remove 'Community Framework': Required by 'VPPAdminTools'.")
  expect(await modsTxt()).toContain(CF)
})

test("r asks, deletes the mod with its keys and reports the count", async () => {
  const workshop = join(dir, "data", "serverfiles", "steamapps", "workshop", "content", "221100", VPP, "keys")
  await mkdir(workshop, { recursive: true })
  await mkdir(join(dir, "data", "serverfiles", "keys"), { recursive: true })
  await writeFile(join(workshop, "vpp.bikey"), "key")
  await writeFile(join(dir, "data", "serverfiles", "keys", "vpp.bikey"), "key")
  const t = await openMods(setup())
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressKey("r")
  expect(await frame(t, "from the list?")).toContain("Remove VPPAdminTools (1708571078) from the list?")
  await t.mockInput.pressKey("y")
  await frame(t)
  expect(await frame(t)).toContain("Removed: VPPAdminTools (1 key deleted)")
  expect(await modsTxt()).toBe(`${CF}\n# ${COT}\n${EXP_BOOK}\n`)
  expect(await exists("data/serverfiles/keys/vpp.bikey")).toBe(false)
})

test("sync needs a running container", async () => {
  const app = setup(false)
  const t = await openMods(app)
  await t.mockInput.pressKey("s")
  expect(await frame(t, "Container must be running to sync.")).toContain("Container must be running to sync.")
  expect(app.runner.calls.some((c) => c.cmd[1] === "exec")).toBe(false)
})

test("s syncs in the container, streams the output and clears [SYNC NEEDED]", async () => {
  const app = setup()
  app.runner.execOutput = ["Syncing 3 mods", "Done."]
  app.runner.python["workshop_search.py"] = { code: 0, stdout: '{"mods": {}, "update_count": 0}', stderr: "" }
  const t = await openMods(app)
  await t.mockInput.pressEnter() // something to sync
  await frame(t)
  await t.mockInput.pressKey("s")
  await frame(t)
  const text = await frame(t)
  expect(text).toContain("$ bash -c /dayz/run.sh sync-mods; a=$?; /dayz/run.sh sync-servermods")
  expect(text).toContain("Done.")
  expect(text).not.toContain("SYNC NEEDED")
  expect(await exists("data/config/.needs_sync")).toBe(false)
  expect(await exists("data/state/update_cache.json")).toBe(true)
  const exec = app.runner.calls.find((c) => c.cmd[1] === "exec")
  expect(exec?.cmd.slice(0, 3)).toEqual(["docker", "exec", "dayz-alpha"])
})

test("a failed sync keeps [SYNC NEEDED] and says why", async () => {
  const app = setup()
  app.runner.execOutput = ["FAILED login with result code Invalid Password"]
  app.runner.execResult = { code: 1, stdout: "", stderr: "" }
  app.runner.python["workshop_search.py"] = { code: 0, stdout: '{"mods": {}, "update_count": 0}', stderr: "" }
  const t = await openMods(app)
  await t.mockInput.pressEnter()
  await frame(t)
  await t.mockInput.pressKey("s")
  await frame(t)
  const text = await frame(t)
  expect(text).toContain("SYNC FAILED")
  expect(text).toContain("SYNC NEEDED")
  expect(await exists("data/config/.needs_sync")).toBe(true)
})

test("new CE files after a sync open the link checklist", async () => {
  const app = setup()
  const mission = join(dir, "data", "serverfiles", "mpmissions", "dayzOffline.chernarusplus")
  await mkdir(mission, { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'class Missions { class DayZ { template="dayzOffline.chernarusplus"; }; };\n')
  const source = join(dir, "cf_types.xml")
  await writeFile(source, '<types><type name="Thing"><nominal>1</nominal></type></types>\n')
  const scan = [
    { mod_id: CF, mod_name: "CF", file_path: source, filename: "types.xml", ce_type: "types", status: "new", linked_filename: "", modified: false, ignored: false },
    { mod_id: VPP, mod_name: "VPP", file_path: source, filename: "spawn.xml", ce_type: "spawnabletypes", status: "new", linked_filename: "", modified: false, ignored: false },
  ]
  app.runner.python["ce_scanner.py"] = { code: 0, stdout: JSON.stringify(scan), stderr: "" }
  app.runner.python["xml_parser.py"] = { code: 0, stdout: "ok", stderr: "" }
  const t = await openMods(app)
  await t.mockInput.pressKey("s")
  await frame(t)
  expect(await frame(t, "2 new CE files found. Choose which to link now?")).toContain("2 new CE files found. Choose which to link now?")
  await t.mockInput.pressKey("y")
  let text = await frame(t)
  expect(text).toContain("NEW CE FILES")
  expect(text).toContain("2 of 2 checked")
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressKey(" ") // uncheck VPP
  expect(await frame(t, "1 of 2 checked")).toContain("1 of 2 checked")
  await t.mockInput.pressKey("l")
  await frame(t)
  text = await frame(t)
  expect(text).toContain("1 file active after the next restart.")
  expect(await Bun.file(join(mission, "CustomCE", "types", `${CF}_types.xml`)).exists()).toBe(true)
  expect(await Bun.file(join(mission, "CustomCE", "spawnabletypes", `${VPP}_spawn.xml`)).exists()).toBe(false)
  const add = app.runner.pythonCalls("xml_parser.py").map((c) => c.cmd.slice(2)).find((a) => a[0] === "add-ce-file")
  expect(add).toEqual(["add-ce-file", join(mission, "cfgeconomycore.xml"), `${CF}_types.xml`, "types", "CustomCE/types"])
  expect(app.legacy).toEqual([])
})

test("removing a mod with linked CE files asks to unlink each", async () => {
  const app = setup()
  const mission = join(dir, "data", "serverfiles", "mpmissions", "dayzOffline.chernarusplus")
  await mkdir(mission, { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'template="dayzOffline.chernarusplus";\n')
  const scan = [{ mod_id: COT, mod_name: "COT", file_path: "/x/types.xml", filename: "types.xml", ce_type: "types",
    status: "linked", linked_filename: `${COT}_types.xml`, modified: false, ignored: false }]
  app.runner.python["ce_scanner.py"] = { code: 0, stdout: JSON.stringify(scan), stderr: "" }
  app.runner.python["xml_parser.py"] = { code: 0, stdout: "Success", stderr: "" }
  const t = await openMods(app)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressArrow("down") // COT (disabled)
  await t.mockInput.pressKey("r")
  await frame(t, "from the list?")
  await t.mockInput.pressKey("y")
  await frame(t)
  expect(await frame(t, `Unlink types.xml?`)).toContain(`Unlink types.xml?`)
  await t.mockInput.pressEnter() // default yes
  await frame(t)
  const remove = app.runner.pythonCalls("xml_parser.py").map((c) => c.cmd.slice(2)).find((a) => a[0] === "remove-ce-file")
  expect(remove).toEqual(["remove-ce-file", join(mission, "cfgeconomycore.xml"), `${COT}_types.xml`])
  expect(await modsTxt()).not.toContain(COT)
  expect(app.legacy).toEqual([])
})

test("q with a pending sync asks first", async () => {
  const t = await openMods(setup())
  await t.mockInput.pressEnter()
  await frame(t)
  await t.mockInput.pressKey("q")
  expect(await frame(t, "Sync is pending! Leave without syncing?")).toContain("Sync is pending! Leave without syncing?")
  await t.mockInput.pressKey("n")
  expect(await frame(t, "MOD MANAGER")).toContain("MOD MANAGER")
  await t.mockInput.pressKey("q")
  await frame(t, "Leave without syncing?")
  await t.mockInput.pressKey("y")
  const text = await frame(t)
  expect(text).toContain("Start server")
})

test("space opens the details of the selected mod, without add", async () => {
  const app = setup()
  steamKnows(app, { id: VPP, name: "VPPAdminTools" })
  const t = await openMods(app)
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressKey(" ")
  await frame(t)
  const text = await frame(t)
  expect(text).toContain("About VPPAdminTools")
  expect(text).toMatch(/In list\s+Client/)
  expect(text).not.toContain("add to list")
  expect(app.legacy).toEqual([])
})

test("a long list scrolls and keeps the selected mod in view", async () => {
  const ids = Array.from({ length: 40 }, (_, i) => String(3000000000 + i))
  await writeFile(join(dir, "data", "config", "mods.txt"), ids.join("\n") + "\n")
  const t = await openMods(setup(), 110, 20)
  expect(await frame(t, ids[0])).toContain(ids[0])
  await t.mockInput.pressArrow("up") // wraps to the last mod
  const text = await frame(t)
  expect(text).toContain(ids[39])
  expect(text).not.toContain(ids[0])
  expect(text).toMatch(/ENTER\s+type/) // key bar still on screen
})
