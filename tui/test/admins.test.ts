import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import {
  ADMIN_TOOLS, addToolAdmin, createSteamNames, dayzAdminPassword, installedTools, isSteam64, rconPassword,
  removeToolAdmin, setDayzAdminPassword, setRconPassword, setVppPassword, toolAdmins, vppPassword, writeAtomic,
} from "../src/domain/admins"
import { bunRunner } from "../src/domain/process"
import { PythonBridge } from "../src/domain/python"
import { instance } from "./fakes"

const python = new PythonBridge(bunRunner, resolve(import.meta.dir, "..", "..", "lib"))
const ID = "76561198012345678"
const ID2 = "76561198000000001"
const tool = (name: string) => ADMIN_TOOLS.find((t) => t.name === name)!
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "admins-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  await mkdir(join(dir, "data", "profile"), { recursive: true })
})
afterEach(() => rm(dir, { recursive: true, force: true }))
const inst = () => instance("alpha", { dir })

test("Steam64 IDs", () => {
  expect(isSteam64(ID)).toBe(true)
  expect(isSteam64("7656119801234567")).toBe(false)
  expect(isSteam64("12345678901234567")).toBe(false)
})

test("tools count only when their mod line is enabled", async () => {
  await writeFile(join(dir, "data", "config", "mods.txt"), "1559212036\n# 1828439124\n 2116151222 \n")
  await writeFile(join(dir, "data", "config", "servermods.txt"), "1564026768\n")
  expect((await installedTools(inst())).map((t) => t.name)).toEqual(["Community Online Tools", "DayZ Expansion"])
})

test("text list tools: add once, remove exactly", async () => {
  const vpp = tool("VPPAdminTools")
  await addToolAdmin(inst(), vpp, ID)
  await addToolAdmin(inst(), vpp, ID)
  await addToolAdmin(inst(), vpp, ID2)
  expect(await toolAdmins(inst(), vpp)).toEqual([ID, ID2])
  await removeToolAdmin(inst(), vpp, ID)
  expect(await toolAdmins(inst(), vpp)).toEqual([ID2])
  await expect(addToolAdmin(inst(), vpp, "123")).rejects.toThrow("Invalid Steam64 ID")
})

test("COT files: admin role, reset to Everyone on remove", async () => {
  const cot = tool("Community Online Tools")
  await addToolAdmin(inst(), cot, ID)
  expect(await toolAdmins(inst(), cot)).toEqual([ID])
  await removeToolAdmin(inst(), cot, ID)
  expect(await toolAdmins(inst(), cot)).toEqual([])
  const record = await readFile(join(dir, "data", "profile", cot.path, `${ID}.json`), "utf8")
  expect(JSON.parse(record)).toEqual({ Steam64ID: ID, RoleName: "Everyone" })
})

test("Expansion JSON keeps its other settings", async () => {
  const exp = tool("DayZ Expansion")
  const file = join(dir, "data", "profile", exp.path)
  await mkdir(join(file, ".."), { recursive: true })
  await writeFile(file, JSON.stringify({ m_Version: 4, EnablePermissions: 1, Admins: [ID2] }))
  await addToolAdmin(inst(), exp, ID)
  expect(await toolAdmins(inst(), exp)).toEqual([ID2, ID])
  await removeToolAdmin(inst(), exp, ID2)
  expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ m_Version: 4, EnablePermissions: 1, Admins: [ID] })
})

test("passwords: VPP file, serverDZ.cfg through config_parser.py, BEServer created when missing", async () => {
  await setVppPassword(inst(), "vpp pass")
  expect(await vppPassword(inst())).toBe("vpp pass")
  const cfg = join(dir, "data", "config", "serverDZ.cfg")
  await writeFile(cfg, 'hostname = "x";\npasswordAdmin = "old";\nmaxPlayers = 60;\n')
  await setDayzAdminPassword(python, inst(), "n&w/p\\w")
  expect(await dayzAdminPassword(inst())).toBe("n&w/p\\w")
  expect(await readFile(cfg, "utf8")).toContain("maxPlayers = 60;")
  await expect(setDayzAdminPassword(python, inst(), 'a"b')).rejects.toThrow("double quote")
  expect(await rconPassword(inst())).toBe("")
  await setRconPassword(python, inst(), "first")
  expect(await rconPassword(inst())).toBe("first")
  await writeFile(join(dir, "data", "config", "BEServer_x64.cfg"), "RConPassword first\nRConPort 2310\n")
  await setRconPassword(python, inst(), "second")
  expect(await readFile(join(dir, "data", "config", "BEServer_x64.cfg"), "utf8")).toContain("RConPort 2310")
  expect(await rconPassword(inst())).toBe("second")
  await expect(setRconPassword(python, inst(), "with space")).rejects.toThrow("spaces")
})

test("a missing passwordAdmin line is appended", async () => {
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'hostname = "x";')
  await setDayzAdminPassword(python, inst(), "adm")
  expect(await dayzAdminPassword(inst())).toBe("adm")
})

test("atomic writes keep the file mode", async () => {
  const file = join(dir, "secret.cfg")
  await writeFile(file, "a", { mode: 0o600 })
  await writeAtomic(file, "b")
  expect((await stat(file)).mode & 0o777).toBe(0o600)
  expect(await readFile(file, "utf8")).toBe("b")
})

test("Steam names: profile XML, cached, short ID when offline", async () => {
  let calls = 0
  const names = createSteamNames(async (url) => {
    calls++
    if (url.includes(ID)) return "<profile><steamID><![CDATA[Survivor]]></steamID></profile>"
    throw new Error("offline")
  })
  expect(await names(ID)).toBe("Survivor")
  expect(await names(ID)).toBe("Survivor")
  expect(calls).toBe(1)
  expect(await names(ID2)).toBe("000001")
})
