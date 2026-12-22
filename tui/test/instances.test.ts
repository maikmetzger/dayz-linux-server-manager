import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { instanceFromFiles, parseKeyValue, scanInstances } from "../src/domain/instances"

let root = ""

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "dayz-scan-"))
  const make = async (folder: string, marker: string | null, env = "") => {
    await mkdir(join(root, folder), { recursive: true })
    if (marker !== null) await writeFile(join(root, folder, ".dayz-instance"), marker)
    if (env) await writeFile(join(root, folder, ".env"), env)
  }
  await make("beta", "INSTANCE_NAME=beta\nDZ_PORT=2402\nDZ_QUERY_PORT=27116\nHOST_NETWORK=no\nLAYOUT=volume\n")
  await make("alpha", "INSTANCE_NAME=alpha\n", "DZ_PORT=2302\nDZ_QUERY_PORT=\"27016\"\n")
  await make("not-an-instance", null)
  await make(".manager", "INSTANCE_NAME=hidden\n")
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

test("parseKeyValue drops comments and quotes", () => {
  expect(parseKeyValue("# x\nA=1\nB=\"two words\"\nC='3'\nbroken\n=x\n")).toEqual({ A: "1", B: "two words", C: "3" })
})

test("marker wins over .env, folder name is the fallback", () => {
  const inst = instanceFromFiles("/s/x", "x", "DZ_PORT=1\n", "INSTANCE_NAME=named\nDZ_PORT=2\nDZ_QUERY_PORT=3\n")
  expect(inst).toEqual({ name: "named", dir: "/s/x", container: "dayz-named", port: "1", queryPort: "3", hostNetwork: true })
})

test("scan finds marked folders, sorted, without hidden ones", async () => {
  const found = await scanInstances(root)
  expect(found.map((i) => i.name)).toEqual(["alpha", "beta"])
  expect(found[0]).toMatchObject({ port: "2302", queryPort: "27016", hostNetwork: true })
  expect(found[1]).toMatchObject({ hostNetwork: false, container: "dayz-beta" })
})

test("missing root gives an empty list", async () => {
  expect(await scanInstances(join(root, "nope"))).toEqual([])
})
