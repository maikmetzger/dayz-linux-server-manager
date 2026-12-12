import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Docker } from "../src/domain/docker"
import { parseAdminPassword, parseBeConfig, Rcon, rconArgs, readCredentials, RconError } from "../src/domain/rcon"
import { FakeRunner, instance } from "./fakes"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "rcon-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("BEServer config and admin password", () => {
  expect(parseBeConfig("RConPassword s3cret\r\nRestrictRCon 0\nRConPort 2310\n")).toEqual({ port: 2310, password: "s3cret" })
  expect(parseBeConfig("RConPassword x")).toEqual({ port: null, password: "x" })
  expect(parseAdminPassword('hostname = "x";\npasswordAdmin = "adm";')).toBe("adm")
  expect(parseAdminPassword("")).toBe("")
})

test("credentials: port from the config or game port + 3", async () => {
  const inst = instance("alpha", { dir, port: "2402" })
  await expect(readCredentials(inst)).rejects.toThrow(RconError)
  await writeFile(join(dir, "data", "config", "BEServer_x64.cfg"), "RConPassword Xk7rconpw\n")
  expect(await readCredentials(inst)).toEqual({ port: 2405, password: "Xk7rconpw", adminPassword: "" })
  await writeFile(join(dir, "data", "config", "BEServer_x64.cfg"), "RConPassword pw\nRConPort 2399\n")
  expect((await readCredentials(inst)).port).toBe(2399)
})

test("passwords go through the environment, not argv", async () => {
  await writeFile(join(dir, "data", "config", "BEServer_x64.cfg"), "RConPassword Xk7rconpw\n")
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'passwordAdmin = "Zq9adminpw";\n')
  const runner = new FakeRunner()
  runner.execResult = { code: 0, stdout: '{"success": true, "response": "Locked", "error": null}\n', stderr: "" }
  const rcon = new Rcon(runner, new Docker(runner), "/app/lib", instance("alpha", { dir }))
  expect(await rcon.action("lock")).toEqual({ success: true, response: "Locked", error: null })
  const [cp, exec] = runner.calls
  expect(cp?.cmd).toEqual(["docker", "cp", "/app/lib/be_rcon.py", "dayz-alpha:/tmp/rcon_client.py"])
  expect(exec?.cmd.join(" ")).not.toContain("Xk7rconpw")
  expect(exec?.cmd.join(" ")).not.toContain("Zq9adminpw")
  expect(exec?.opts?.env).toEqual({ RCON_PASSWORD: "Xk7rconpw", ADMIN_PASSWORD: "Zq9adminpw" })
  expect(exec?.cmd).toContain("--admin-password-env")
  await rcon.action("unlock")
  expect(runner.calls.filter((c) => c.cmd[1] === "cp")).toHaveLength(1) // copied once
})

test("raw commands skip the admin login", () => {
  expect(rconArgs(2305, { command: "players" }, true)).toEqual(
    ["--host", "127.0.0.1", "--port", "2305", "--command", "players", "--password-env", "RCON_PASSWORD"])
})
