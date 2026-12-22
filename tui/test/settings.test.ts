import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { bunRunner } from "../src/domain/process"
import { PythonBridge } from "../src/domain/python"
import { checkValue, displayValue, parseRule, ruleHint, SettingsError, SettingsService } from "../src/domain/settings"
import { BESERVER, SERVERDZ, type SettingsFile } from "../src/domain/settingsFields"

const ROOT = resolve(import.meta.dir, "..", "..")
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "settings-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'hostname = "Alpha";\nmaxPlayers = 60;\npassword = "";\n')
  await writeFile(join(dir, "data", "config", "BEServer_x64.cfg"), "RConPassword old\nRConPort 2305\n")
})
afterEach(() => rm(dir, { recursive: true, force: true }))

const service = () => new SettingsService(new PythonBridge(bunRunner, join(ROOT, "lib")), dir)

test("rules and hints follow the Bash editor", () => {
  expect(parseRule("int:1-127")).toEqual({ type: "int", min: 1, max: 127 })
  expect(parseRule("float:0.1-64")).toEqual({ type: "float", min: 0.1, max: 64 })
  expect(parseRule("enum:Short,Full")).toEqual({ type: "enum", values: ["Short", "Full"] })
  expect(parseRule(undefined)).toEqual({ type: "string" })
  expect(ruleHint("int:1-127")).toBe("(1-127)")
  expect(ruleHint("bool")).toBe("(0 or 1)")
  expect(ruleHint("string:0-32")).toBe("")
})

test("values are checked before they reach the file", () => {
  const check = (file: SettingsFile, key: string, value: string) => checkValue(file, key, value)
  expect(check(SERVERDZ, "maxPlayers", "40")).toBeNull()
  expect(check(SERVERDZ, "maxPlayers", "400")).toBe("Between 1 and 127.")
  expect(check(SERVERDZ, "maxPlayers", "4.5")).toBe("Enter a whole number.")
  expect(check(SERVERDZ, "serverTimeAcceleration", "0.5")).toBeNull()
  expect(check(SERVERDZ, "disable3rdPerson", "yes")).toBe("Enter 0 or 1.")
  expect(check(SERVERDZ, "timeStampFormat", "Long")).toBe("One of: Short, Full.")
  expect(check(SERVERDZ, "hostname", "")).toBe("1 to 255 characters.")
  expect(check(SERVERDZ, "hostname", 'My "Best"')).toBe("Double quotes and line breaks are not allowed.")
  expect(check(SERVERDZ, "password", "")).toBeNull()
  expect(check(BESERVER, "RConPassword", "a b")).toBe("The value must not be empty or contain spaces.")
})

test("passwords are masked, missing and empty values are marked", () => {
  expect(displayValue("passwordAdmin", "secret")).toBe("********")
  expect(displayValue("RConPassword", "secret")).toBe("********")
  expect(displayValue("hostname", "Alpha")).toBe("Alpha")
  expect(displayValue("motd", undefined)).toBe("(not set)")
  expect(displayValue("password", "")).toBe("(empty)")
})

test("reads and writes through config_parser.py with one backup per session", async () => {
  const svc = service()
  expect(await svc.read(SERVERDZ)).toEqual({ hostname: "Alpha", maxPlayers: "60", password: "" })
  await svc.write(SERVERDZ, "hostname", "Beta; Server")
  await svc.write(SERVERDZ, "motdInterval", "5")
  const cfg = join(dir, "data", "config", "serverDZ.cfg")
  expect(await readFile(cfg, "utf8")).toBe('hostname = "Beta; Server";\nmaxPlayers = 60;\npassword = "";\nmotdInterval = 5;\n')
  expect(await readFile(`${cfg}.bak`, "utf8")).toBe('hostname = "Alpha";\nmaxPlayers = 60;\npassword = "";\n')
  await svc.write(BESERVER, "RConPassword", "n3w")
  expect(await readFile(join(dir, "data", "config", "BEServer_x64.cfg"), "utf8")).toBe("RConPassword n3w\nRConPort 2305\n")
})

test("invalid values and parser errors become SettingsError", async () => {
  const svc = service()
  await expect(svc.write(SERVERDZ, "maxPlayers", "999")).rejects.toThrow(SettingsError)
  await rm(join(dir, "data", "config", "serverDZ.cfg"))
  expect(await svc.exists(SERVERDZ)).toBe(false)
  await expect(svc.read(SERVERDZ)).rejects.toThrow("Config file not found")
})
