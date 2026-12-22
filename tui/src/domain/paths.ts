// Where things live. Defaults match the manager image (docker/manager/Dockerfile);
// the environment overrides them for tests and local runs.
import { join, resolve } from "node:path"

export type Paths = {
  /** Repository root: server-manager.sh, lib/, data/ */
  appDir: string
  libDir: string
  serversRoot: string
  managerData: string
  /** Mod name cache shared with lib/mods.sh */
  modNameCache: string
  /** Working copy of data/workshop_rules.json (seeded by the entrypoint) */
  rulesFile: string
}

export function resolvePaths(env: Record<string, string | undefined> = process.env): Paths {
  const appDir = env.DAYZ_APP_DIR || resolve(import.meta.dir, "..", "..", "..")
  const managerData = env.DAYZ_MANAGER_DATA || join(appDir, "data")
  return {
    appDir,
    libDir: join(appDir, "lib"),
    serversRoot: env.DAYZ_SERVERS_ROOT || "/servers",
    managerData,
    modNameCache: join(managerData, "cache", "mod-names.cache"),
    rulesFile: join(managerData, "workshop_rules.json"),
  }
}
