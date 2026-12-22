// Entry point of the manager UI (docs/PORTING.md).
import { render } from "@opentui/solid"
import { createCliRenderer } from "@opentui/core"
import { App } from "./app/App"
import type { AppDeps } from "./app/context"
import { Docker } from "./domain/docker"
import { scanInstances } from "./domain/instances"
import { legacyCommand, runLegacyScreen } from "./domain/legacy"
import { readModSummary } from "./domain/mods"
import { ModService } from "./domain/modservice"
import { resolvePaths } from "./domain/paths"
import { bunRunner } from "./domain/process"
import { PythonBridge, readConfigValue } from "./domain/python"
import { Rcon } from "./domain/rcon"
import { createSteamNames } from "./domain/admins"
import { releaseImage } from "./domain/update"
import { createManagerStore } from "./state/store"
import { join } from "node:path"
import { reportAppError } from "./app/errors"

const paths = resolvePaths()
const python = new PythonBridge(bunRunner, paths.libDir)
const docker = new Docker(bunRunner)
const renderer = await createCliRenderer({ exitOnCtrlC: false })

function quit(code = 0): never {
  renderer.destroy()
  process.exit(code)
}

const deps: AppDeps = {
  runner: bunRunner,
  docker,
  python,
  paths,
  openTerminal: (cmd) => runLegacyScreen(renderer, cmd),
  store: createManagerStore({ docker, scanInstances: () => scanInstances(paths.serversRoot) }),
  async loadDetails(inst) {
    const [mods, hostname] = await Promise.all([
      readModSummary(inst.dir, paths.modNameCache),
      readConfigValue(python, "cfg", join(inst.dir, "data", "config", "serverDZ.cfg"), "hostname"),
    ])
    return { mods, hostname }
  },
  openLegacy: (action, inst, modId) => runLegacyScreen(renderer, legacyCommand(paths.appDir, action, inst?.name, modId)),
  modService: (inst) => new ModService({
    dir: inst.dir, container: inst.container, python, docker,
    nameCacheFile: paths.modNameCache, rulesFile: paths.rulesFile,
  }),
  watchStats: (inst, onSample) => docker.watchStats(inst.container, onSample),
  rcon: (inst) => new Rcon(bunRunner, docker, paths.libDir, inst),
  steamName: createSteamNames(),
  release: releaseImage(),
  quit,
}

// A rejection no screen caught becomes an alert; Bun would otherwise exit and
// leave the terminal in raw mode. A synchronous crash still restores it.
process.on("unhandledRejection", (reason) => reportAppError(reason))
process.on("uncaughtException", (error) => {
  renderer.destroy()
  console.error(error)
  process.exit(1)
})

renderer.keyInput.on("keypress", (key) => {
  if (key.ctrl && key.name === "c") quit()
})

await render(() => <App deps={deps} />, renderer)
