import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Docker } from "../src/domain/docker"
import { ModService, parseStatusLine, syncText } from "../src/domain/modservice"
import { PythonBridge } from "../src/domain/python"
import { FakeRunner } from "./fakes"

let dir = ""
let runner: FakeRunner

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "modservice-"))
  await mkdir(join(dir, "data", "config"), { recursive: true })
  runner = new FakeRunner()
})

afterEach(() => rm(dir, { recursive: true, force: true }))

function service() {
  return new ModService({
    dir, container: "dayz-alpha", python: new PythonBridge(runner, "/app/lib"), docker: new Docker(runner),
    nameCacheFile: join(dir, "names"), rulesFile: join(dir, "rules.json"), fetch: async () => ({ ok: false, json: async () => ({}) }),
  })
}

const workshop = () => join(dir, "data", "serverfiles", "steamapps", "workshop", "content", "221100")

test("status line fields, with defaults for short or empty lines", () => {
  expect(parseStatusLine("2025-01-01 10:00|2025-01-02 11:00|x|1|UD")).toEqual(
    { wsDate: "2025-01-01 10:00", syncDate: "2025-01-02 11:00", hasUpdate: true, reason: "UD" })
  expect(parseStatusLine("")).toEqual({ wsDate: "-", syncDate: "-", hasUpdate: false, reason: "" })
})

test("synced column prefers MISSING FILE over MISSING LINK", () => {
  expect(syncText({ syncDate: "x", reason: "" })).toBe("x")
  expect(syncText({ syncDate: "x", reason: "UD" })).toBe("MISSING LINK")
  expect(syncText({ syncDate: "x", reason: "DM" })).toBe("MISSING FILE")
})

test("mod_status.py gets both workshop folders, the IDs and the update cache", async () => {
  await writeFile(join(dir, "data", "config", "mods.txt"), "1\n2\n")
  runner.python["mod_status.py"] = { code: 0, stdout: "a|b|c|0|\nd|e|f|1|U\n", stderr: "" }
  const state = await service().load()
  const call = runner.pythonCalls("mod_status.py")[0]!
  expect(call.cmd.slice(2)).toEqual([
    "--workshop-dir", join(dir, "serverfiles", "steamapps", "workshop", "content", "221100"),
    "--workshop-dir", workshop(), "1", "2"])
  expect(call.opts?.stdin).toBe('{"mods": {}, "update_count": 0, "checked_at": 0}')
  expect(state.rows.map((r) => [r.id, r.wsDate, r.hasUpdate])).toEqual([["1", "a", false], ["2", "d", true]])
})

test("a failing mod_status.py still lists the mods", async () => {
  await writeFile(join(dir, "data", "config", "mods.txt"), "1\n")
  const state = await service().load()
  expect(state.rows).toHaveLength(1)
  expect(state.rows[0]!.syncDate).toBe("-")
})

test("update check sends installed versions and stores the answer", async () => {
  await mkdir(join(workshop(), "1"), { recursive: true })
  await writeFile(join(workshop(), "1", ".installed_version"), "1700000000\n")
  await mkdir(join(workshop(), "2"), { recursive: true })
  await utimes(join(workshop(), "2"), 1600000000, 1600000000)
  runner.python["workshop_search.py"] = { code: 0, stdout: '{"mods": {"1": {}}, "update_count": 1}', stderr: "" }
  const rows = [{ id: "1" }, { id: "2" }, { id: "3" }] as never
  expect(await service().checkUpdates(rows)).toBe(1)
  const sent = JSON.parse(runner.pythonCalls("workshop_search.py")[0]!.cmd.at(-1)!)
  expect(sent).toEqual({ 1: 1700000000, 2: 1600000000, 3: 0 })
  expect(await readFile(join(dir, "data", "state", "update_cache.json"), "utf8")).toContain('"update_count":1')
})

test("update check without Steam keeps the old cache", async () => {
  runner.python["workshop_search.py"] = { code: 1, stdout: "", stderr: "offline" }
  expect(await service().checkUpdates([{ id: "1" }] as never)).toBeNull()
  expect(await Bun.file(join(dir, "data", "state", "update_cache.json")).exists()).toBe(false)
})

test("fix runs fix-mods and fix-servermods in the container", async () => {
  const lines: string[] = []
  await service().fixMods((l) => lines.push(l))
  const exec = runner.calls.find((c) => c.cmd[1] === "exec")!
  expect(exec.cmd).toEqual(["docker", "exec", "dayz-alpha", "bash", "-c", "/dayz/run.sh fix-mods && /dayz/run.sh fix-servermods"])
  expect(lines[0]).toBe("$ bash -c /dayz/run.sh fix-mods && /dayz/run.sh fix-servermods")
})

test("CE scan needs a mission folder and passes both mod lists", async () => {
  expect(await service().ceFiles(true)).toEqual([])
  expect(runner.pythonCalls("ce_scanner.py")).toHaveLength(0)
  const mission = join(dir, "data", "serverfiles", "mpmissions", "dayzOffline.enoch")
  await mkdir(mission, { recursive: true })
  await writeFile(join(dir, "data", "config", "serverDZ.cfg"), 'template = "dayzOffline.enoch";\n')
  runner.python["ce_scanner.py"] = { code: 0, stdout: "[]", stderr: "" }
  await service().ceFiles(true)
  const args = runner.pythonCalls("ce_scanner.py")[0]!.cmd.slice(2)
  expect(args).toContain("--only-new")
  expect(args.join(" ")).toContain(`--mission-path ${mission}`)
  expect(args.filter((a) => a === "--mods-file")).toHaveLength(2)
  expect(args.join(" ")).toContain(`--ignore-file ${join(mission, "CustomCE", ".ce_ignored.json")}`)
})

test("a failed sync keeps [SYNC NEEDED], a good one clears it", async () => {
  const flag = join(dir, "data", "config", ".needs_sync")
  await writeFile(flag, "")
  let code = 1
  runner.answer = (cmd) => cmd.includes("exec") ? { code, stdout: "", stderr: "" } : undefined
  const svc = service()
  expect((await svc.sync(() => {})).code).toBe(1)
  expect(await Bun.file(flag).exists()).toBe(true)
  code = 0
  expect((await svc.sync(() => {})).code).toBe(0)
  expect(await Bun.file(flag).exists()).toBe(false)
  const exec = runner.calls.find((c) => c.cmd.includes("exec"))!
  expect(exec.cmd.at(-1)).toContain('[ "$a" -eq 0 ] && [ "$b" -eq 0 ]')
})
