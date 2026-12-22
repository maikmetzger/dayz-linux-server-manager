import { afterEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkField, checkForm, defaultForm, installCommand, InstanceAdmin, randomSecret, rebuildCommand } from "../src/domain/install"
import { FakeRunner, instance } from "./fakes"

const dirs: string[] = []
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

const alpha = instance("alpha", { port: "2302", queryPort: "27016" })
const beta = instance("beta", { port: "2402", queryPort: "27017" })

test("random secrets are letters and digits of the asked length", () => {
  const a = randomSecret()
  expect(a).toMatch(/^[A-Za-z0-9]{20}$/)
  expect(randomSecret(8)).toHaveLength(8)
  expect(randomSecret()).not.toBe(a)
})

test("the default form takes a free name and free ports", () => {
  expect(defaultForm([])).toMatchObject({ name: "server1", port: "2302", queryPort: "27016", hostNetwork: true, rconExternal: false, start: true })
  const next = defaultForm([alpha, beta, instance("server1", { port: "2502", queryPort: "27018" })])
  expect(next).toMatchObject({ name: "server2", port: "2602", queryPort: "27019" })
  expect(next.adminPass).not.toBe(next.rconPass)
  expect(checkForm({ ...next, steamUser: "me", steamPass: "pw" }, [alpha, beta])).toEqual({})
})

test("every field is checked", () => {
  const form = { ...defaultForm([alpha]), steamUser: "me", steamPass: "pw" }
  expect(checkField({ ...form, name: "-x" }, "name", [alpha])).toContain("Letters")
  expect(checkField({ ...form, name: "ALPHA" }, "name", [alpha])).toBe("An instance named ALPHA exists already.")
  expect(checkField({ ...form, port: "2304" }, "port", [alpha])).toBe("Ports 2304-2307 overlap with alpha (2302-2305).")
  expect(checkField({ ...form, port: "65534" }, "port", [])).toBe("A number from 1024 to 65532.")
  expect(checkField({ ...form, port: "80" }, "port", [])).toContain("1024")
  expect(checkField({ ...form, port: "2402", queryPort: "2404" }, "queryPort", [])).toBe("Inside the game ports 2402-2405.")
  expect(checkField({ ...form, queryPort: "27016" }, "queryPort", [alpha])).toBe("alpha uses this query port.")
  expect(checkField({ ...form, steamUser: "Anonymous" }, "steamUser", [])).toBe("Anonymous cannot download DayZ.")
  expect(checkField({ ...form, steamUser: " " }, "steamUser", [])).toContain("Steam account")
  expect(checkField({ ...form, steamPass: "" }, "steamPass", [])).toBe("Needed for steamcmd.")
  expect(checkField({ ...form, adminPass: "abc" }, "adminPass", [])).toBe("At least 6 characters.")
  expect(checkField({ ...form, rconPass: 'with"quote' }, "rconPass", [])).toContain("No spaces, quotes")
  expect(checkField({ ...form, rconPass: "with space" }, "rconPass", [])).toContain("No spaces")
})

test("passwords go into the environment, never into the arguments", () => {
  const form = { ...defaultForm([]), steamUser: " me ", steamPass: "steam secret", adminPass: "Admin123", rconPass: "Rcon1234", hostNetwork: false, start: false }
  const { cmd, env } = installCommand("/app", form)
  expect(cmd).toEqual(["bash", "/app/install-dayz-docker.sh", "--name", "server1", "--port", "2302", "--query-port", "27016",
    "--no-host-net", "--steam-user", "me", "--no-start"])
  expect(cmd.join(" ")).not.toContain("secret")
  expect(env).toEqual({ DAYZ_STEAM_PASS: "steam secret", DAYZ_ADMIN_PASS: "Admin123", DAYZ_RCON_PASS: "Rcon1234" })
  expect(installCommand("/app", { ...form, start: true, rconExternal: true }).cmd.at(-1)).toBe("--rcon-external")
  expect(rebuildCommand("/app", alpha, true)).toEqual(["bash", "/app/install-dayz-docker.sh", "--rebuild-image", "alpha", "--recreate"])
  expect(rebuildCommand("/app", alpha, false)).toEqual(["bash", "/app/install-dayz-docker.sh", "--rebuild-image", "alpha"])
})

/** A temp servers root with one marked instance folder, one unmarked folder and a folder beside the root. */
async function sandbox() {
  const base = await mkdtemp(join(tmpdir(), "delete-test-"))
  dirs.push(base)
  const root = join(base, "servers")
  const marked = join(root, "alpha")
  const unmarked = join(root, "beta")
  const outside = join(base, "outside")
  await mkdir(join(marked, "data"), { recursive: true })
  await writeFile(join(marked, ".dayz-instance"), "INSTANCE_NAME=alpha\n")
  await writeFile(join(marked, "docker-compose.yml"), "services: {}\n")
  await mkdir(unmarked)
  await mkdir(outside)
  await writeFile(join(outside, ".dayz-instance"), "INSTANCE_NAME=outside\n")
  return { root, marked, unmarked, outside }
}

const isDir = (path: string) => stat(path).then((s) => s.isDirectory(), () => false)

test("delete stops the container, then removes the marked instance folder", async () => {
  const { root, marked } = await sandbox()
  const runner = new FakeRunner()
  const lines: string[] = []
  await new InstanceAdmin(runner, "/app", root).delete(instance("alpha", { dir: marked }), (l) => lines.push(l))
  expect(runner.calls.map((c) => c.cmd)).toEqual([["docker", "compose", "down", "--remove-orphans"], ["docker", "rm", "-f", "dayz-alpha"]])
  expect(runner.calls[0]!.opts?.cwd).toBe(marked)
  expect(await isDir(marked)).toBe(false)
  expect(lines.at(-1)).toBe(`$ rm -rf ${marked}`)
})

test("delete refuses folders without a marker, the root itself and folders outside the root", async () => {
  const { root, unmarked, outside } = await sandbox()
  const admin = new InstanceAdmin(new FakeRunner(), "/app", root)
  await expect(admin.delete(instance("beta", { dir: unmarked }), () => {})).rejects.toThrow("No instance marker")
  await expect(admin.delete(instance("x", { dir: root }), () => {})).rejects.toThrow("is not an instance folder")
  await expect(admin.delete(instance("x", { dir: outside }), () => {})).rejects.toThrow("is not an instance folder")
  await expect(admin.delete(instance("x", { dir: join(root, "alpha", "data") }), () => {})).rejects.toThrow("is not an instance folder")
  for (const dir of [root, unmarked, outside]) expect(await isDir(dir)).toBe(true)
})

test("game and query ports are checked against both ranges of the other instances", () => {
  const form = { ...defaultForm([alpha]), steamUser: "me", steamPass: "pw" }
  // alpha: game 2302-2305, query 27016
  expect(checkField({ ...form, port: "2402", queryPort: "2303" }, "queryPort", [alpha])).toBe("Inside the game ports of alpha (2302-2305).")
  expect(checkField({ ...form, port: "27014" }, "port", [alpha])).toBe("Ports 27014-27017 contain the query port of alpha (27016).")
  // defaults step around a query port that sits where the next game ports would go
  const odd = instance("odd", { port: "2302", queryPort: "2402" })
  expect(defaultForm([odd])).toMatchObject({ port: "2502" })
})

test("rebuild names the instance folder, installer output loses its terminal codes", async () => {
  expect(rebuildCommand("/app", instance("Alpha", { dir: "/servers/alpha" }), false))
    .toEqual(["bash", "/app/install-dayz-docker.sh", "--rebuild-image", "alpha"])
  const { stripTerminalCodes } = await import("../src/domain/install")
  expect(stripTerminalCodes("\x1b[38;2;178;0;0m\x1b[1m▶ CLI Mode\x1b[0m")).toBe("▶ CLI Mode")
  expect(stripTerminalCodes("\x1b[?25h\x1b(B\x1b[m\x1b[?1049l")).toBe("")
  const runner = new FakeRunner()
  runner.answer = (_cmd, opts) => {
    for (const l of ["\x1b[37mInstance name: s1\x1b[0m", "\x1b[?25h\x1b(B\x1b[m\x1b[?1049l", ""]) opts?.onLine?.(l)
    return { code: 0, stdout: "", stderr: "" }
  }
  const lines: string[] = []
  await new InstanceAdmin(runner, "/app", "/servers").rebuild(alpha, false, (l) => lines.push(l))
  expect(lines).toEqual(["Instance name: s1", ""])
})
