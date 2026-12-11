import { describe, expect, test } from "bun:test"
import {
  composeSteps, Docker, healthFromText, isDayzContainer, MISSING, parsePs, statusLabel,
} from "../src/domain/docker"
import { FakeRunner } from "./fakes"

describe("parsePs", () => {
  test("keeps DayZ containers with state and health", () => {
    const text = [
      "dayz-alpha\trunning\tUp 3 minutes (healthy)",
      "dayz-beta\texited\tExited (0) 2 hours ago",
      "dayz-gamma\trunning\tUp 5 seconds (health: starting)",
      "postgres\trunning\tUp 2 days",
      "dayz-manager-x_1\trunning\tUp",
    ].join("\n")
    const map = parsePs(text)
    expect([...map.keys()]).toEqual(["dayz-alpha", "dayz-beta", "dayz-gamma"])
    expect(map.get("dayz-alpha")).toEqual({ state: "running", health: "healthy", text: "Up 3 minutes (healthy)" })
    expect(map.get("dayz-gamma")?.health).toBe("starting")
  })

  test("unknown state counts as dead, not running", () => {
    expect(parsePs("dayz-a\tweird\tx").get("dayz-a")?.state).toBe("dead")
  })
})

test("container name rule matches lib/docker.sh", () => {
  expect(isDayzContainer("dayz-server1")).toBe(true)
  expect(isDayzContainer("dayz-")).toBe(false)
  expect(isDayzContainer("dayz-a_b")).toBe(false)
  expect(isDayzContainer("dayz-" + "a".repeat(33))).toBe(false)
})

test("health text", () => {
  expect(healthFromText("Up 1 minute (unhealthy)")).toBe("unhealthy")
  expect(healthFromText("Up 1 minute")).toBe("")
})

test("status labels", () => {
  expect(statusLabel({ state: "running", health: "", text: "" })).toBe("RUNNING")
  expect(statusLabel({ state: "running", health: "starting", text: "" })).toBe("STARTING")
  expect(statusLabel({ state: "running", health: "unhealthy", text: "" })).toBe("UNHEALTHY")
  expect(statusLabel({ state: "exited", health: "", text: "" })).toBe("STOPPED")
  expect(statusLabel(MISSING)).toBe("NOT CREATED")
})

test("restart is stop then up, like the Bash menu", () => {
  expect(composeSteps("restart")).toEqual([["stop"], ["up", "-d"]])
  expect(composeSteps("start")).toEqual([["up", "-d"]])
})

describe("Docker", () => {
  test("compose runs in the instance folder and streams output", async () => {
    const runner = new FakeRunner()
    runner.composeOutput = ["Container dayz-a Started"]
    const lines: string[] = []
    const res = await new Docker(runner).compose("/servers/a", "restart", (l) => lines.push(l))
    expect(res.code).toBe(0)
    expect(runner.composeCalls().map((c) => [c.cmd.slice(1), c.opts?.cwd])).toEqual([
      [["compose", "stop"], "/servers/a"],
      [["compose", "up", "-d"], "/servers/a"],
    ])
    expect(lines).toEqual(["$ docker compose stop", "Container dayz-a Started", "$ docker compose up -d", "Container dayz-a Started"])
  })

  test("compose stops at the first failing step", async () => {
    const runner = new FakeRunner()
    runner.composeResult = { code: 1, stdout: "", stderr: "boom" }
    const res = await new Docker(runner).compose("/servers/a", "restart", () => {})
    expect(res.code).toBe(1)
    expect(runner.composeCalls()).toHaveLength(1)
  })

  test("listDayz throws the docker error", async () => {
    const runner = new FakeRunner()
    runner.run = async () => ({ code: 1, stdout: "", stderr: "\nCannot connect to the Docker daemon\n" })
    await expect(new Docker(runner).listDayz()).rejects.toThrow("Cannot connect to the Docker daemon")
  })

  test("watchEvents passes DayZ container names only", () => {
    const runner = new FakeRunner()
    const seen: string[] = []
    new Docker(runner).watchEvents((name) => seen.push(name))
    runner.emit("dayz-alpha")
    runner.emit("portainer")
    runner.emit("  dayz-beta  ")
    expect(seen).toEqual(["dayz-alpha", "dayz-beta"])
  })
})
