// CE link/merge with the real lib/xml_parser.py and lib/merge_tracking.py.
import { afterEach, expect, test } from "bun:test"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { CeService, ceTypeLabel, isMergeOnly, linkedName, type CeFile } from "../src/domain/ce"
import { bunRunner } from "../src/domain/process"
import { PythonBridge } from "../src/domain/python"
import { lootInstance } from "./support/loot-fixture"

const python = new PythonBridge(bunRunner, join(import.meta.dir, "..", "..", "lib"))
const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

async function fixture() {
  const f = await lootInstance()
  dirs.push(f.dir)
  await rm(join(f.mission, "cfgeconomycore.xml")) // setup() writes the full one
  return { ...f, ce: new CeService(python, f.dir) }
}

const file = (path: string, extra: Partial<CeFile> = {}): CeFile => ({
  mod_id: "1559212036", mod_name: "CF", file_path: path, filename: "types.xml", ce_type: "types",
  status: "new", linked_filename: "", modified: false, ignored: false, ...extra,
})

test("link copies the file, keeps a snapshot and registers it; unlink removes the entry", async () => {
  const { dir, mission, ce } = await fixture()
  const source = join(dir, "mod_types.xml")
  await writeFile(source, '<types><type name="Thing"><nominal>1</nominal></type></types>\n')
  const name = await ce.link(file(source))
  expect(name).toBe("1559212036_types.xml")
  expect(await readFile(join(mission, "CustomCE", "types", name), "utf8")).toContain("Thing")
  expect(await readFile(join(mission, "CustomCE", "types", ".originals", name), "utf8")).toContain("Thing")
  let core = await readFile(join(mission, "cfgeconomycore.xml"), "utf8")
  expect(core).toMatch(/<ce folder="CustomCE\/types">[\s\S]*?<file name="1559212036_types.xml" type="types"/)
  await ce.unlink(file(source, { status: "linked", linked_filename: name }))
  core = await readFile(join(mission, "cfgeconomycore.xml"), "utf8")
  expect(core).not.toContain(name)
})

test("link refuses a file that is not XML", async () => {
  const { dir, mission, ce } = await fixture()
  const source = join(dir, "broken.xml")
  await writeFile(source, "<types><type name=\"x\">\n")
  await expect(ce.link(file(source))).rejects.toThrow("not valid XML")
  expect(await Bun.file(join(mission, "CustomCE", "types", "1559212036_types.xml")).exists()).toBe(false)
})

test("merge-only types merge into the mission file, report collisions and unmerge", async () => {
  const { dir, mission, ce } = await fixture()
  await writeFile(join(mission, "cfgrandompresets.xml"),
    '<randompresets>\n    <cargo chance="0.1" name="foodVillage"><item name="Apple" chance="0.1"/></cargo>\n</randompresets>\n')
  const source = join(dir, "presets.xml")
  await writeFile(source, '<randompresets>\n    <cargo chance="0.2" name="modLoot"><item name="Rag" chance="0.3"/></cargo>\n</randompresets>\n')
  const presets = file(source, { filename: "cfgrandompresets.xml", ce_type: "randompresets" })
  expect(await ce.collisions(presets)).toBe(0)
  expect(await ce.activate(presets)).toContain("Merged 1")
  expect(await readFile(join(mission, "cfgrandompresets.xml"), "utf8")).toContain("modLoot")
  expect(await ce.collisions(presets)).toBe(1)
  await ce.deactivate(presets)
  const after = await readFile(join(mission, "cfgrandompresets.xml"), "utf8")
  expect(after).not.toContain("modLoot")
  expect(after).toContain("foodVillage")
})

test("names and labels", () => {
  expect(linkedName("123", "my types (1).xml")).toBe("123_mytypes1.xml")
  expect(isMergeOnly("eventgroups")).toBe(true)
  expect(isMergeOnly("events")).toBe(false)
  expect(ceTypeLabel("eventspawns")).toBe("event pos")
  expect(ceTypeLabel("weird")).toBe("other")
})

test("a local CustomCE file is linked under its own name and the scan sees it as linked", async () => {
  const { dir, mission, ce } = await fixture()
  const local = join(mission, "CustomCE", "types", "my_types.xml")
  await mkdir(join(mission, "CustomCE", "types"), { recursive: true })
  await writeFile(local, '<types><type name="Mine"><nominal>1</nominal></type></types>\n')
  const file = { mod_id: "LOCAL", mod_name: "LOCAL", file_path: local, filename: "my_types.xml", ce_type: "types",
    status: "unlinked", linked_filename: "", modified: false, ignored: false }
  expect(linkedName("LOCAL", "my types.xml")).toBe("mytypes.xml")
  expect(await ce.link(file)).toBe("my_types.xml")
  const core = await readFile(join(mission, "cfgeconomycore.xml"), "utf8")
  expect(core).toContain('name="my_types.xml"')
  expect(core).not.toContain("LOCAL_")
  expect(await readFile(local, "utf8")).toContain("Mine")
  const scan = await python.json<CeFile[]>("ce_scanner.py", ["scan", "--format", "json", "--workshop-dir", join(dir, "ws"),
    "--mission-path", mission, "--instance-dir", dir])
  // linked now: the orphan scan no longer offers it
  expect(scan.filter((f) => f.filename === "my_types.xml")).toEqual([])
})
