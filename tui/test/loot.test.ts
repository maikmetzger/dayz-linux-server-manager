import { afterEach, expect, test } from "bun:test"
import { readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { checkLootValue, findTypesXml, LootService, lootFiles, setFlags, vanillaPath, type LootItem } from "../src/domain/loot"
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
  return f
}

test("lootFiles lists types.xml first, then core, db files and mission configs that exist", async () => {
  const { dir, types } = await fixture()
  const files = await lootFiles(dir)
  expect(files.map((f) => f.label)).toEqual([
    "Main economy (types.xml)", "Economy core (cfgeconomycore.xml)", "globals.xml", "events.xml", "cfggameplay.json",
  ])
  expect(files[0]!.path).toBe(types)
})

test("findTypesXml falls back to a search when db/types.xml is missing", async () => {
  const { dir, mission, types } = await fixture()
  const moved = join(mission, "types.xml")
  await writeFile(moved, await readFile(types))
  await rm(types)
  expect(await findTypesXml(dir)).toBe(moved)
})

test("query filters by name, category, usage and tier and reports the vanilla values", async () => {
  const { types } = await fixture()
  const loot = new LootService(python)
  await loot.ensureVanilla(types)
  expect((await loot.query(types)).map((i) => i.name)).toEqual(["AKM", "Apple", "BakedBeansCan", "M4A1", "Rag"])
  expect((await loot.query(types, { name: "a" })).map((i) => i.name)).toEqual(["AKM", "Apple", "BakedBeansCan", "M4A1", "Rag"].filter((n) => /a/i.test(n)))
  expect((await loot.query(types, { category: "food" })).map((i) => i.name)).toEqual(["Apple", "BakedBeansCan"])
  expect((await loot.query(types, { usage: "Town" })).map((i) => i.name)).toEqual(["BakedBeansCan", "Rag"])
  expect((await loot.query(types, { tier: "Tier4", category: "weapons" })).map((i) => i.name)).toEqual(["AKM", "M4A1"])
  const meta = await loot.metadata(types)
  expect(meta.categories).toEqual(["food", "tools", "weapons"])
  expect(meta.tiers).toEqual(["Tier1", "Tier2", "Tier3", "Tier4"])
})

test("update writes one field, the vanilla copy keeps the old value", async () => {
  const { types } = await fixture()
  const loot = new LootService(python)
  await loot.ensureVanilla(types)
  const [akm] = await loot.query(types, { name: "AKM" })
  await loot.update(types, akm!, "nominal", "25")
  const [after] = await loot.query(types, { name: "AKM" })
  expect(after!.nominal).toBe("25")
  expect(after!.nominal_v).toBe("10")
  expect(await readFile(vanillaPath(types), "utf8")).toContain("<nominal>10</nominal>")
  // a second open keeps the first vanilla copy
  await loot.ensureVanilla(types)
  expect(await readFile(vanillaPath(types), "utf8")).toContain("<nominal>10</nominal>")
})

test("update refuses values xml_parser.py would write blindly", async () => {
  const { types } = await fixture()
  const loot = new LootService(python)
  const [akm] = await loot.query(types, { name: "AKM" })
  const before = await readFile(types, "utf8")
  await expect(loot.update(types, akm!, "min", "abc")).rejects.toThrow("whole number")
  await expect(loot.update(types, akm!, "min", "11")).rejects.toThrow("above nominal")
  expect(await readFile(types, "utf8")).toBe(before)
})

test("checkLootValue and setFlags", () => {
  const item = { nominal: "10", min: "5" } as LootItem
  expect(checkLootValue(item, "nominal", "4")).toContain("below min")
  expect(checkLootValue(item, "lifetime", "-1")).toContain("whole number")
  expect(checkLootValue(item, "lifetime", "99999999")).toContain("At most")
  expect(checkLootValue(item, "restock", "1800")).toBeNull()
  expect(setFlags({ count_in_map: "1", count_in_hoarder: "0", count_in_cargo: "1", count_in_player: "0", crafted: "0", deloot: "1" }))
    .toEqual(["Map", "Cargo", "DeLoot"])
})

test("isTypes tells types.xml from other economy files", async () => {
  const { types, mission } = await fixture()
  const loot = new LootService(python)
  expect(await loot.isTypes(types)).toBe(true)
  expect(await loot.isTypes(join(mission, "db", "globals.xml"))).toBe(false)
})
