import { expect, test } from "bun:test"
import { runInTerminal } from "../src/domain/terminal"

test("terminal is handed over and taken back, also when the program fails", async () => {
  const events: string[] = []
  const terminal = {
    suspend: async () => void events.push("suspend"),
    resume: async () => void events.push("resume"),
  }
  const code = await runInTerminal(terminal, ["x"], async () => {
    events.push("run")
    return 2
  })
  expect(code).toBe(2)
  await expect(runInTerminal(terminal, ["x"], async () => { throw new Error("spawn") })).rejects.toThrow("spawn")
  expect(events).toEqual(["suspend", "run", "resume", "suspend", "resume"])
})
