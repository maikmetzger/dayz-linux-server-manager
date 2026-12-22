// Modular loot dashboard against the real lib/ce_scanner.py, xml_parser.py and merge_tracking.py.
import { afterEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { App } from "../src/app/App"
import { backupStamp, parseBackups } from "../src/domain/ce"
import { bunRunner } from "../src/domain/process"
import { fakeApp, instance, tick } from "./fakes"
import { lootInstance } from "./support/loot-fixture"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined
const dirs: string[] = []
afterEach(async () => {
  current?.renderer.destroy()
  current = undefined
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const LIB = join(import.meta.dir, "..", "..", "lib")
const REAL = ["ce_scanner.py", "xml_parser.py", "merge_tracking.py"]
const MOD = "1559212036"

/** An instance with one enabled mod that ships a types file and random presets. */
async function setup() {
  const f = await lootInstance()
  dirs.push(f.dir)
  await writeFile(join(f.dir, "data", "config", "mods.txt"), `${MOD}\n`)
  const mod = join(f.dir, "data", "serverfiles", "steamapps", "workshop", "content", "221100", MOD)
  await mkdir(join(mod, "extras"), { recursive: true })
  await writeFile(join(mod, "meta.cpp"), 'name = "LootPack";\n')
  await writeFile(join(mod, "extras", "lootpack_types.xml"), '<types>\n    <type name="Crowbar"><nominal>3</nominal></type>\n</types>\n')
  await writeFile(join(mod, "extras", "cfgrandompresets.xml"),
    '<randompresets>\n    <cargo chance="0.2" name="lootpackCargo"><item name="Crowbar" chance="0.3"/></cargo>\n</randompresets>\n')
  await writeFile(join(f.mission, "cfgrandompresets.xml"), '<randompresets>\n    <cargo chance="0.1" name="foodVillage"/>\n</randompresets>\n')
  const app = fakeApp([instance("alpha", { dir: f.dir })])
  const run = app.runner.run.bind(app.runner)
  app.runner.run = async (cmd, opts) => {
    const script = REAL.find((s) => cmd[1]?.endsWith(s))
    return script ? bunRunner.run([cmd[0]!, join(LIB, script), ...cmd.slice(2)], opts) : run(cmd, opts)
  }
  return { ...f, app, mod }
}

async function frame(t: Setup) {
  await tick(60)
  await t.renderOnce()
  return t.captureCharFrame()
}

async function until(t: Setup, check: (text: string) => boolean, timeout = 4000) {
  const start = Date.now()
  let last = ""
  while (Date.now() - start < timeout) {
    last = await frame(t)
    if (check(last)) return last
  }
  return last
}
const has = (text: string) => (frame: string) => frame.includes(text)

async function press(t: Setup, ...keys: string[]) {
  for (const key of keys) {
    if (key === "enter") await t.mockInput.pressEnter()
    else if (key === "down" || key === "up") await t.mockInput.pressArrow(key)
    else if (key === "esc") await t.mockInput.pressEscape()
    else await t.mockInput.pressKey(key)
    await tick(40)
  }
}

async function openModular(app: ReturnType<typeof fakeApp>) {
  current = await testRender(() => <App deps={app.deps} />, { width: 120, height: 34 })
  await tick(20)
  await current.mockInput.pressEnter()
  await tick(20)
  const rows = (await frame(current)).split("\n")
  const y = rows.findIndex((l) => l.includes("Loot economy"))
  await current.mockMouse.click(rows[y]!.indexOf("Loot economy"), y)
  await until(current, has("Modular loot (CustomCE)"))
  await press(current, "enter")
  await until(current, has("2 files"))
  return current
}

const row = (text: string, file: string) => text.split("\n").find((l) => l.includes(file)) ?? ""

test("lists the mod's CE files with their state", async () => {
  const { app } = await setup()
  const t = await openModular(app)
  const text = await frame(t)
  expect(text).toContain("MODULAR LOOT")
  expect(text).toContain("2 files · 0 active")
  expect(row(text, "lootpack_types.xml")).toMatch(/unlinked\s+types\s+LootPack/)
  expect(row(text, "cfgrandompresets.xml")).toMatch(/unmerged\s+presets\s+LootPack/)
})

test("l links and unlinks a file; i ignores it", async () => {
  const { app, mission } = await setup()
  const t = await openModular(app)
  const lootRow = (await frame(t)).split("\n").findIndex((l) => l.includes("lootpack_types.xml"))
  const presetsRow = (await frame(t)).split("\n").findIndex((l) => l.includes("cfgrandompresets.xml"))
  if (lootRow > presetsRow) await press(t, "down")
  await press(t, "l")
  expect(await frame(t)).toContain("Link lootpack_types.xml of LootPack?")
  await press(t, "enter")
  let text = await until(t, has("1 active"))
  expect(row(text, "lootpack_types.xml")).toMatch(/linked/)
  const core = await readFile(join(mission, "cfgeconomycore.xml"), "utf8")
  expect(core).toContain(`${MOD}_lootpack_types.xml`)
  await press(t, "i")
  expect(await frame(t)).toContain("cannot be ignored")
  await press(t, "enter", "l", "enter")
  text = await until(t, has("0 active"))
  expect(row(text, "lootpack_types.xml")).toMatch(/unlinked/)
  await press(t, "i")
  text = await until(t, (f) => /ignored/.test(row(f, "lootpack_types.xml")))
  expect(row(text, "lootpack_types.xml")).toMatch(/ignored/)
  const ignore = JSON.parse(await readFile(join(mission, "CustomCE", ".ce_ignored.json"), "utf8"))
  expect(ignore.ignored).toEqual([`${MOD}|lootpack_types.xml`])
})

test("l merges random presets into the mission file and unmerges them", async () => {
  const { app, mission } = await setup()
  const t = await openModular(app)
  const lines = (await frame(t)).split("\n")
  if (lines.findIndex((l) => l.includes("cfgrandompresets.xml")) > lines.findIndex((l) => l.includes("lootpack_types.xml"))) await press(t, "down")
  await press(t, "l")
  expect(await frame(t)).toContain("Merge the entries of cfgrandompresets.xml")
  await press(t, "enter")
  let text = await until(t, has("1 active"))
  expect(row(text, "cfgrandompresets.xml")).toMatch(/merged/)
  expect(await readFile(join(mission, "cfgrandompresets.xml"), "utf8")).toContain("lootpackCargo")
  await press(t, "l", "enter")
  text = await until(t, has("0 active"))
  expect(await readFile(join(mission, "cfgrandompresets.xml"), "utf8")).not.toContain("lootpackCargo")
})

test("enter on a linked copy saves a backup that r rolls back to; d deletes the copy", async () => {
  const { app, mission } = await setup()
  const t = await openModular(app)
  const lines = (await frame(t)).split("\n")
  if (lines.findIndex((l) => l.includes("lootpack_types.xml")) > lines.findIndex((l) => l.includes("cfgrandompresets.xml"))) await press(t, "down")
  await press(t, "r")
  expect(await frame(t)).toContain("Only linked copies have backups.")
  await press(t, "enter", "l", "enter")
  await until(t, has("1 active"))
  const copy = join(mission, "CustomCE", "types", `${MOD}_lootpack_types.xml`)
  // is-types says yes for this file: Enter opens the types editor, after the backup
  await press(t, "enter")
  await until(t, has("Crowbar"))
  await press(t, "esc")
  await until(t, has("MODULAR LOOT"))
  await writeFile(copy, "<types/>\n") // an edit
  await press(t, "r")
  let text = await frame(t)
  expect(text).toContain(`ROLLBACK ${MOD}_LOOTPACK_TYPES.XML`)
  expect(text).toContain("edit")
  await press(t, "1", "y")
  text = await until(t, has("is back to"))
  expect(await readFile(copy, "utf8")).toContain("Crowbar")
  await press(t, "d")
  expect(await frame(t)).toContain(`Delete ${MOD}_lootpack_types.xml from CustomCE`)
  await press(t, "y")
  text = await until(t, has("0 active"))
  expect(await Bun.file(copy).exists()).toBe(false)
  expect(await readFile(join(mission, "cfgeconomycore.xml"), "utf8")).not.toContain(`${MOD}_lootpack_types.xml`)
  const audit = await readFile(join(app.deps.store.instances()[0]!.dir, "data", "state", "ce_audit.log"), "utf8")
  expect(audit).toMatch(/BACKUP: .*RESTORE: .*DELETE: /s)
})

test("b browses the mod folder; esc comes back", async () => {
  const { app } = await setup()
  const t = await openModular(app)
  await press(t, "b")
  let text = await until(t, has("meta.cpp"))
  expect(text).toContain("extras")
  await press(t, "q")
  text = await until(t, has("MODULAR LOOT"))
  expect(text).toContain("2 files")
})

test("backup names parse newest first", () => {
  expect(backupStamp(new Date(2025, 2, 1, 9, 5, 7))).toBe("20250301_090507")
  const list = parseBackups("/b", "a_types.xml", [
    "a_types_20250301_090507_edit.xml", "a_types_20250302_100000_prerestore.xml", "other_20250301_090507_edit.xml", "a_types.xml",
  ])
  expect(list).toEqual([
    { path: "/b/a_types_20250302_100000_prerestore.xml", when: "2025-03-02 10:00:00", reason: "prerestore" },
    { path: "/b/a_types_20250301_090507_edit.xml", when: "2025-03-01 09:05:07", reason: "edit" },
  ])
})

test("linking again keeps an edited copy unless replacing is chosen", async () => {
  const { app, mission } = await setup()
  const t = await openModular(app)
  const lines = (await frame(t)).split("\n")
  if (lines.findIndex((l) => l.includes("lootpack_types.xml")) > lines.findIndex((l) => l.includes("cfgrandompresets.xml"))) await press(t, "down")
  await press(t, "l", "enter")
  await until(t, has("1 active"))
  await press(t, "l", "enter")
  await until(t, has("0 active"))
  const copy = join(mission, "CustomCE", "types", `${MOD}_lootpack_types.xml`)
  await writeFile(copy, '<types>\n    <type name="MyEdit"><nominal>9</nominal></type>\n</types>\n')
  await press(t, "l", "enter")
  expect(await frame(t)).toContain("Keep my copy")
  await press(t, "1")
  await until(t, has("1 active"))
  expect(await readFile(copy, "utf8")).toContain("MyEdit")
  await press(t, "l", "enter")
  await until(t, has("0 active"))
  await press(t, "l", "enter", "2")
  await until(t, has("1 active"))
  expect(await readFile(copy, "utf8")).toContain("Crowbar")
})
