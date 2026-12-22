import { afterEach, beforeEach, expect, test } from "bun:test"
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  backupBeforeEdit, checkNewName, containerLogCommand, createEntry, fileTailCommand, listDir, removeEntry,
  restoreBackup, sizeText, timeText,
} from "../src/domain/files"

let dir: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "files-"))
  await mkdir(join(dir, "logs"))
  await writeFile(join(dir, "logs", "a.log"), "x")
  await writeFile(join(dir, "logs", "b.log"), "y")
  await writeFile(join(dir, "server.RPT"), "hello")
  await writeFile(join(dir, ".hidden"), "")
  await mkdir(join(dir, "BattlEye"))
})
afterEach(() => rm(dir, { recursive: true, force: true }))

test("listing skips hidden names, puts folders first, counts files of folders", async () => {
  const entries = await listDir(dir)
  expect(entries.map((e) => e.name)).toEqual(["BattlEye", "logs", "server.RPT"])
  expect(entries.find((e) => e.name === "logs")?.fileCount).toBe(2)
  expect(entries.find((e) => e.name === "server.RPT")?.size).toBe(5)
})

test("folders mode, ignore pattern and filter", async () => {
  expect((await listDir(dir, { mode: "folders" })).map((e) => e.name)).toEqual(["BattlEye", "logs"])
  expect((await listDir(dir, { ignore: /^BattlEye$/ })).map((e) => e.name)).toEqual(["logs", "server.RPT"])
  expect((await listDir(dir, { filter: /rpt/i })).map((e) => e.name)).toEqual(["server.RPT"])
})

test("sizes and times read like the Bash browser", () => {
  expect(sizeText(10)).toBe("10B")
  expect(sizeText(1945)).toBe("1.8K")
  expect(sizeText(3 * 1048576 + 104858)).toBe("3.1M")
  expect(timeText(null)).toBe("-")
  expect(timeText(new Date(2026, 0, 2, 3, 4, 5))).toBe("2026-01-02 03:04:05")
})

test("create, back up, restore and delete", async () => {
  expect(checkNewName("a/b")).not.toBeNull()
  expect(checkNewName("")).not.toBeNull()
  expect(checkNewName("new.txt")).toBeNull()
  await createEntry(dir, "new.txt", "file")
  await createEntry(dir, "sub", "folder")
  const file = join(dir, "server.RPT")
  await backupBeforeEdit(file)
  await writeFile(file, "changed")
  expect(await restoreBackup(`${file}.bak`)).toBe(file)
  expect(await readFile(file, "utf8")).toBe("hello")
  await expect(restoreBackup(file)).rejects.toThrow()
  await removeEntry(join(dir, "logs"))
  expect((await listDir(dir)).map((e) => e.name)).toEqual(["BattlEye", "sub", "new.txt", "server.RPT", "server.RPT.bak"])
})

test("log commands", () => {
  expect(containerLogCommand("docker", "dayz-alpha")).toEqual(["docker", "logs", "-f", "--tail=100", "dayz-alpha"])
  expect(fileTailCommand("/p/x.RPT", 50)).toEqual(["tail", "-n", "50", "-F", "/p/x.RPT"])
})
