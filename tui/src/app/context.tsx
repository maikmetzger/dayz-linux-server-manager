// Everything a screen needs from outside, in one object. main.tsx builds the
// real one, tests build one with fakes.
import { createContext, useContext } from "solid-js"
import type { Instance } from "../domain/instances"
import type { LegacyAction } from "../domain/legacy"
import type { ModSummary } from "../domain/mods"
import type { ModService } from "../domain/modservice"
import type { ManagerStore } from "../state/store"

export type InstanceDetails = { mods: ModSummary; hostname: string | null }

export type AppDeps = {
  store: ManagerStore
  /** Mod summary and server name of one instance (files plus lib/config_parser.py). */
  loadDetails(inst: Instance): Promise<InstanceDetails>
  /** Opens a screen of the Bash TUI on the real terminal; resolves with its exit code. */
  openLegacy(action: LegacyAction, inst?: Instance, modId?: string): Promise<number>
  /** Mod list logic of one instance (files, lib/*.py, Steam, docker exec). */
  modService(inst: Instance): ModService
  quit(): void
}

const AppContext = createContext<AppDeps>()

export const AppProvider = AppContext.Provider

export function useApp(): AppDeps {
  const deps = useContext(AppContext)
  if (!deps) throw new Error("useApp needs an AppProvider")
  return deps
}
