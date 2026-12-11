import { expect, test } from "bun:test"
import { createRoot } from "solid-js"
import { Docker, statusLabel } from "../src/domain/docker"
import { createManagerStore } from "../src/state/store"
import { FakeRunner, instance, tick } from "./fakes"

function setup() {
  const runner = new FakeRunner()
  const alpha = instance("alpha")
  const store = createRoot(() =>
    createManagerStore({ docker: new Docker(runner), scanInstances: async () => [alpha], eventDebounceMs: 1, reconnectMs: 1 }))
  return { runner, alpha, store }
}

test("a docker event updates the status without a key press", async () => {
  const { runner, alpha, store } = setup()
  runner.psText = "dayz-alpha\texited\tExited (0)"
  await store.refresh()
  const stop = store.watch()
  expect(statusLabel(store.statusOf(alpha))).toBe("STOPPED")

  runner.psText = "dayz-alpha\trunning\tUp 1 second (health: starting)"
  runner.emit("dayz-alpha")
  await tick(20)
  expect(statusLabel(store.statusOf(alpha))).toBe("STARTING")
  stop()
})

test("event bursts cause one docker ps", async () => {
  const { runner, store } = setup()
  const stop = store.watch()
  for (let i = 0; i < 5; i++) runner.emit("dayz-alpha")
  await tick(20)
  expect(runner.calls.filter((c) => c.cmd[1] === "ps")).toHaveLength(1)
  stop()
})

test("the event stream reconnects when docker restarts", async () => {
  const { runner, store } = setup()
  const stop = store.watch()
  runner.dropStreams()
  await tick(20)
  expect(runner.calls.filter((c) => c.cmd[1] === "events")).toHaveLength(2)
  stop()
})

test("an action is busy while it runs and refuses a second one", async () => {
  const { runner, alpha, store } = setup()
  runner.hold = true
  runner.composeOutput = ["Container dayz-alpha Started"]
  const first = store.runAction(alpha, "start")
  await tick()
  expect(store.busyOf(alpha)).toBe("start")
  expect(await store.runAction(alpha, "stop")).toBe(false)
  runner.release()
  expect(await first).toBe(true)
  expect(store.busyOf(alpha)).toBeUndefined()
  expect(store.logOf(alpha)).toEqual(["$ docker compose up -d", "Container dayz-alpha Started", "Done: start"])
})

test("docker errors are shown, not thrown", async () => {
  const { runner, store } = setup()
  runner.run = async () => ({ code: 1, stdout: "", stderr: "permission denied" })
  await store.refresh()
  expect(store.dockerError()).toBe("permission denied")
})
