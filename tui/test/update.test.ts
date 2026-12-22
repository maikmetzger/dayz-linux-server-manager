// Manager update: release detection and the pull with image ids before and after.
import { expect, test } from "bun:test"
import { ManagerUpdate, releaseImage, RESTART_EXIT_CODE } from "../src/domain/update"
import { defaultHostNetwork } from "../src/domain/install"
import { FakeRunner } from "./fakes"

test("release image only in release mode", () => {
  expect(releaseImage({ DAYZ_RELEASE: "1", DAYZ_MANAGER_IMAGE: " ghcr.io/x/dayz-manager:latest " })).toBe("ghcr.io/x/dayz-manager:latest")
  expect(releaseImage({ DAYZ_RELEASE: "0", DAYZ_MANAGER_IMAGE: "dayz-manager:local" })).toBeNull()
  expect(releaseImage({ DAYZ_RELEASE: "1" })).toBeNull()
  expect(RESTART_EXIT_CODE).toBe(75)
})

test("pull reports a changed image id", async () => {
  const runner = new FakeRunner()
  const ids = ["sha256:a", "sha256:b"]
  runner.answer = (cmd) => (cmd[1] === "image" ? { code: 0, stdout: `${ids.shift()}\n`, stderr: "" } : undefined)
  const lines: string[] = []
  expect(await new ManagerUpdate(runner, "img").pull((l) => lines.push(l))).toEqual({ ok: true, changed: true })
  expect(lines[0]).toBe("$ docker pull img")
  expect(runner.calls.map((c) => c.cmd)).toContainEqual(["docker", "pull", "img"])
})

test("pull of a missing image that fails changes nothing", async () => {
  const runner = new FakeRunner()
  runner.answer = (cmd) => ({ code: 1, stdout: "", stderr: cmd[1] === "pull" ? "denied" : "no such image" })
  expect(await new ManagerUpdate(runner, "img").pull(() => {})).toEqual({ ok: false, changed: false })
})

test("bridge networking is the default when the launcher asks for it", () => {
  expect(defaultHostNetwork({})).toBe(true)
  expect(defaultHostNetwork({ DAYZ_NETWORK_DEFAULT: "bridge" })).toBe(false)
})
