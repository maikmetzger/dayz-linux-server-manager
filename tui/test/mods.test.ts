import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { activeIds, buildModList, listedIds, parseNameCache, parseUpdateCount, readModSummary } from "../src/domain/mods"

const MODS = "1559212036\n# 1564026768\n  1828439124  \n123abc\n#comment\n\n"
const SERVERMODS = "1828439124\n2545327648\n"

test("listed IDs include commented ones, like get_all_mod_ids", () => {
  expect(listedIds(MODS)).toEqual(["1559212036", "1564026768", "1828439124"])
})

test("active IDs are uncommented lines only", () => {
  expect([...activeIds(MODS)]).toEqual(["1559212036", "1828439124"])
})

test("mod types follow get_mod_type", () => {
  const names = parseNameCache("1559212036|CF\n1828439124|Expansion|Core\n")
  expect(buildModList(MODS, SERVERMODS, names)).toEqual([
    { id: "1559212036", name: "CF", type: "client" },
    { id: "1564026768", name: "Workshop 1564026768", type: "disabled" },
    { id: "1828439124", name: "Expansion|Core", type: "both" },
    { id: "2545327648", name: "Workshop 2545327648", type: "server" },
  ])
})

test("update count tolerates broken JSON", () => {
  expect(parseUpdateCount('{"update_count": 2}')).toBe(2)
  expect(parseUpdateCount("not json")).toBe(0)
  expect(parseUpdateCount('{"update_count": -1}')).toBe(0)
})

let dir = ""
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dayz-mods-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await mkdir(join(dir, "data", "state"), { recursive: true })
  await writeFile(join(dir, "data", "config", "mods.txt"), MODS)
  await writeFile(join(dir, "data", "config", ".needs_sync"), "")
  await writeFile(join(dir, "data", "state", "update_cache.json"), '{"update_count": 1}')
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("summary reads the instance files", async () => {
  const summary = await readModSummary(dir, join(dir, "missing-cache"))
  expect(summary).toMatchObject({ enabled: 2, needsSync: true, updateCount: 1 })
  expect(summary.mods).toHaveLength(3)
})
