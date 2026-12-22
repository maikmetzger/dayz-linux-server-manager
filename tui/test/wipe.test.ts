import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { findStorageDir, missionsRoot, wipe } from "../src/domain/wipe"

let dir: string
let storage: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "wipe-"))
  storage = join(missionsRoot(dir), "dayzOffline.chernarusplus", "storage_1")
  await mkdir(join(storage, "data"), { recursive: true })
  for (const f of ["players.db", "players.db-journal", "vehicles.bin"]) await writeFile(join(storage, f), "x")
  for (const f of ["types.bin", "types.001", "dynamic_001.bin", "dynamics.bin", "events.bin", "building_001.bin"]) {
    await writeFile(join(storage, "data", f), "x")
  }
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("finds storage_1 of the active mission, not of a map the server ran before", async () => {
  const cfgDir = join(dir, "data", "config")
  await mkdir(cfgDir, { recursive: true })
  await writeFile(join(cfgDir, "serverDZ.cfg"), 'class Missions { class DayZ { template = "dayzOffline.enoch"; }; };\n')
  const enoch = join(missionsRoot(dir), "dayzOffline.enoch")
  await mkdir(enoch)
  expect(await findStorageDir(dir)).toEqual({ mission: enoch, storage: null })
  await mkdir(join(enoch, "storage_1"))
  expect(await findStorageDir(dir)).toEqual({ mission: enoch, storage: join(enoch, "storage_1") })
  await writeFile(join(cfgDir, "serverDZ.cfg"), 'template = "dayzOffline.chernarusplus";\n')
  expect((await findStorageDir(dir)).storage).toBe(storage)
  expect(await findStorageDir(join(dir, "nothing"))).toEqual({ mission: null, storage: null })
})

test("players and vehicles remove their files", async () => {
  const removed = await wipe(storage, new Set(["players", "vehicles"]))
  expect(removed.map((p) => p.split("/").at(-1))).toEqual(["players.db", "players.db-journal", "vehicles.bin"])
  expect(await readdir(storage)).toEqual(["data"])
})

test("loot alone keeps buildings, bases empty the whole data folder", async () => {
  await wipe(storage, new Set(["loot"]))
  expect(await readdir(join(storage, "data"))).toEqual(["building_001.bin"])
  await wipe(storage, new Set(["bases", "loot"]))
  expect(await readdir(join(storage, "data"))).toEqual([])
})
