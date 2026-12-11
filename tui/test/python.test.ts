import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { bunRunner } from "../src/domain/process"
import { PythonBridge, PythonError, readConfigValue } from "../src/domain/python"

const LIB = resolve(import.meta.dir, "..", "..", "lib")
const bridge = new PythonBridge(bunRunner, LIB)
let dir = ""

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "dayz-py-"))
  await writeFile(join(dir, "serverDZ.cfg"), 'hostname = "My \\"Test\\" Server";\nmaxPlayers = 60;\n')
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

test("reads a value through lib/config_parser.py", async () => {
  expect(await readConfigValue(bridge, "cfg", join(dir, "serverDZ.cfg"), "maxPlayers")).toBe("60")
  expect(await readConfigValue(bridge, "cfg", join(dir, "serverDZ.cfg"), "hostname")).toContain("Test")
})

test("missing key or file gives null", async () => {
  expect(await readConfigValue(bridge, "cfg", join(dir, "serverDZ.cfg"), "nope")).toBeNull()
  expect(await readConfigValue(bridge, "cfg", join(dir, "missing.cfg"), "hostname")).toBeNull()
})

test("a failing module raises PythonError", async () => {
  await expect(bridge.json("does_not_exist.py")).rejects.toBeInstanceOf(PythonError)
})

test("stdin reaches the module", async () => {
  const res = await bunRunner.run(["python3", "-c", "import sys; print(sys.stdin.read().upper())"], { stdin: "abc" })
  expect(res.stdout.trim()).toBe("ABC")
})
