import { expect, test } from "bun:test"
import { legacyCommand, runLegacyScreen } from "../src/domain/legacy"

test("command opens one screen of server-manager.sh", () => {
  expect(legacyCommand("/app", "modular-loot", "alpha")).toEqual(["bash", "/app/server-manager.sh", "--action", "modular-loot", "--instance", "alpha"])
  expect(legacyCommand("/app", "modular-loot", "alpha", "1559212036")).toEqual(
    ["bash", "/app/server-manager.sh", "--action", "modular-loot", "--instance", "alpha", "--mod", "1559212036"])
  expect(legacyCommand("/app", "install")).toEqual(["bash", "/app/server-manager.sh", "--action", "install"])
})

test("terminal is handed over and taken back, also when bash fails", async () => {
  const events: string[] = []
  const terminal = {
    suspend: async () => void events.push("suspend"),
    resume: async () => void events.push("resume"),
  }
  const code = await runLegacyScreen(terminal, ["x"], async () => {
    events.push("run")
    return 2
  })
  expect(code).toBe(2)
  await expect(runLegacyScreen(terminal, ["x"], async () => { throw new Error("spawn") })).rejects.toThrow("spawn")
  expect(events).toEqual(["suspend", "run", "resume", "suspend", "resume"])
})
