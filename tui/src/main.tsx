// Entry point of the new manager UI (phase 2 of docs/PORTING.md).
import { render } from "@opentui/solid"
import { createCliRenderer } from "@opentui/core"
import { App } from "./app/App"
import type { AppDeps } from "./app/context"
import { Docker } from "./domain/docker"
import { scanInstances } from "./domain/instances"
import { legacyCommand, runLegacyScreen } from "./domain/legacy"
import { readModSummary } from "./domain/mods"
import { resolvePaths } from "./domain/paths"
import { bunRunner } from "./domain/process"
import { PythonBridge, readConfigValue } from "./domain/python"
import { createManagerStore } from "./state/store"
import { join } from "node:path"

const paths = resolvePaths()
const python = new PythonBridge(bunRunner, paths.libDir)
const renderer = await createCliRenderer({ exitOnCtrlC: false })

function quit(): never {
  renderer.destroy()
  process.exit(0)
}

const deps: AppDeps = {
  store: createManagerStore({ docker: new Docker(bunRunner), scanInstances: () => scanInstances(paths.serversRoot) }),
  async loadDetails(inst) {
    const [mods, hostname] = await Promise.all([
      readModSummary(inst.dir, paths.modNameCache),
      readConfigValue(python, "cfg", join(inst.dir, "data", "config", "serverDZ.cfg"), "hostname"),
    ])
    return { mods, hostname }
  },
  openLegacy: (action, inst) => runLegacyScreen(renderer, legacyCommand(paths.appDir, action, inst?.name)),
  quit,
}

renderer.keyInput.on("keypress", (key) => {
  if (key.ctrl && key.name === "c") quit()
})

await render(() => <App deps={deps} />, renderer)
