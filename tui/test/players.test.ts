import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { bunRunner } from "../src/domain/process"
import { PythonBridge } from "../src/domain/python"
import {
  banDateText, banDurationText, listBans, parseBanDuration, parseMaxPlayers, PlayerAdmin, syncPlayers, timeText,
} from "../src/domain/players"
import { FakeRcon, FakeRunner, instance } from "./fakes"

const LIB = resolve(import.meta.dir, "..", "..", "lib")
const python = new PythonBridge(bunRunner, LIB)
let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "players-"))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("durations follow ban_player_dialog: a typo is refused, not a permanent ban", () => {
  expect(parseBanDuration("perm")).toEqual({ minutes: -1, human: "permanent" })
  expect(parseBanDuration("Permanent")).toEqual({ minutes: -1, human: "permanent" })
  expect(parseBanDuration("30m")).toEqual({ minutes: 30, human: "30 minutes" })
  expect(parseBanDuration("2H")).toEqual({ minutes: 120, human: "2 hours" })
  expect(parseBanDuration("7d")).toEqual({ minutes: 10080, human: "7 days" })
  for (const bad of ["0d", "7", "7w", "forever", ""]) expect(parseBanDuration(bad)).toBeNull()
})

test("small formatters", () => {
  expect(timeText(12)).toBe("12m")
  expect(timeText(185)).toBe("3h05m")
  expect(parseMaxPlayers('maxPlayers = 42;')).toBe(42)
  expect(parseMaxPlayers("")).toBe(60)
  expect(banDateText("2026-12-22T10:15:30Z")).toBe("2026-12-22 10:15")
  expect(banDateText("never")).toBe("Never")
  expect(banDurationText(0)).toBe("Permanent")
  expect(banDurationText(90)).toBe("90m")
})

test("sessions through lib/player_manager.py, lobby players without GUID keep their row", async () => {
  const inst = instance("alpha", { dir })
  const players = {
    count: 2, error: null,
    players: [
      { id: 0, name: "Survivor", ping: 31, guid: "abc123", ip: "1.2.3.4", status: "OK" },
      { id: 1, name: "Lobby Guy", ping: 0, guid: "", ip: "5.6.7.8", status: "Lobby" },
    ],
  }
  const start = Date.UTC(2026, 11, 22, 10, 0)
  await syncPlayers(python, inst, players, start)
  const rows = await syncPlayers(python, inst, players, start + 65 * 60_000)
  expect(rows).toHaveLength(2)
  expect(rows[0]).toMatchObject({ id: "0", name: "Survivor", ping: "31", guid: "abc123", minutes: 65 })
  expect(rows[1]).toMatchObject({ name: "Lobby Guy", guid: "", minutes: 0, joined: "?" })
})

test("ban list rows through lib/ban_manager.py", async () => {
  const inst = instance("alpha", { dir })
  const admin = new PlayerAdmin(bunRunnerWithFakeDocker(), python, new FakeRcon(), inst)
  await admin.ban({ name: "Griefer", guid: "g1" }, parseBanDuration("2h")!, "Base raiding")
  const bans = await listBans(python, inst)
  expect(bans).toHaveLength(1)
  expect(bans[0]).toMatchObject({ guid: "g1", name: "Griefer", reason: "Base raiding", minutes: 120 })
  expect(bans[0]!.expires).not.toBe("never")
  await admin.unban("g1")
  expect(await listBans(python, inst)).toEqual([])
})

/** Real python, fake docker: docker exec calls are recorded and succeed. */
function bunRunnerWithFakeDocker() {
  const fake = new FakeRunner()
  return {
    run: (cmd: string[], opts?: Parameters<typeof bunRunner.run>[1]) => (cmd[0] === "docker" ? fake.run(cmd, opts) : bunRunner.run(cmd, opts)),
    stream: bunRunner.stream,
  }
}

test("ban: kick, bans.txt line as an argument, loadBans, record; warnings for failed RCON steps", async () => {
  const runner = new FakeRunner()
  const rcon = new FakeRcon()
  rcon.results.loadbans = { success: false, response: "", error: "timeout" }
  runner.python["ban_manager.py"] = { code: 0, stdout: '{"success": true}', stderr: "" }
  const admin = new PlayerAdmin(runner, new PythonBridge(runner, "/app/lib"), rcon, instance("alpha"))
  const outcome = await admin.ban({ name: "Bad; rm -rf /", guid: "deadbeef" }, { minutes: -1, human: "permanent" }, "x")
  expect(outcome.warnings).toEqual(["loadBans failed, the ban applies after the next server restart"])
  expect(rcon.calls.map((c) => c.action)).toEqual(["kick", "loadbans"])
  const exec = runner.calls.find((c) => c.cmd[1] === "exec")!.cmd
  expect(exec.slice(0, 5)).toEqual(["docker", "exec", "dayz-alpha", "sh", "-c"])
  expect(exec.slice(-2)).toEqual(["deadbeef -1", "/dayz/serverfiles/battleye/bans.txt"])
  const add = runner.calls.find((c) => c.cmd[1]?.endsWith("ban_manager.py"))!.cmd
  expect(add).toContain("perm")
})

test("ban refuses lobby players and reports a lost record", async () => {
  const runner = new FakeRunner()
  const admin = new PlayerAdmin(runner, new PythonBridge(runner, "/app/lib"), new FakeRcon(), instance("alpha"))
  await expect(admin.ban({ name: "Lobby", guid: "" }, { minutes: 30, human: "30 minutes" }, "x")).rejects.toThrow("no verified GUID")
  runner.python["ban_manager.py"] = { code: 1, stdout: '{"success": false, "error": "disk full"}', stderr: "" }
  await expect(admin.ban({ name: "P", guid: "g" }, { minutes: 30, human: "30 minutes" }, "x")).rejects.toThrow("disk full")
})

test("unban removes exactly the GUID line inside the container", async () => {
  const runner = new FakeRunner()
  runner.python["ban_manager.py"] = { code: 0, stdout: "{}", stderr: "" }
  const admin = new PlayerAdmin(runner, new PythonBridge(runner, "/app/lib"), new FakeRcon(), instance("alpha"))
  expect(await admin.unban("g1")).toEqual({ warnings: [] })
  const exec = runner.calls.find((c) => c.cmd[1] === "exec")!.cmd
  expect(exec.slice(-2)).toEqual(["g1", "/dayz/serverfiles/battleye/bans.txt"])
  await expect(admin.unban("")).rejects.toThrow("no GUID")
})

test("the container script really removes only the exact first field", async () => {
  const file = join(dir, "bans.txt")
  await writeFile(file, "g1 -1\ng12 -1\nx g1\n")
  const script = `[ -f "$2" ] || exit 0; awk -v key="$1" '$1 != key' "$2" > "$2.tmp" && mv "$2.tmp" "$2"`
  const res = await bunRunner.run(["sh", "-c", script, "_", "g1", file])
  expect(res.code).toBe(0)
  expect(await readFile(file, "utf8")).toBe("g12 -1\nx g1\n")
  await mkdir(join(dir, "unused"), { recursive: true })
})
