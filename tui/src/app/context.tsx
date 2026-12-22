// Everything a screen needs from outside, in one object. main.tsx builds the
// real one, tests build one with fakes.
import { createContext, useContext } from "solid-js"
import type { Instance } from "../domain/instances"
import type { LegacyAction } from "../domain/legacy"
import type { ModSummary } from "../domain/mods"
import type { ModService } from "../domain/modservice"
import type { Docker } from "../domain/docker"
import type { Paths } from "../domain/paths"
import type { ProcessRunner, StreamHandle } from "../domain/process"
import type { PythonBridge } from "../domain/python"
import type { RconClient } from "../domain/rcon"
import type { StatsSample } from "../domain/stats"
import type { ManagerStore } from "../state/store"

export type InstanceDetails = { mods: ModSummary; hostname: string | null }

export type AppDeps = {
  store: ManagerStore
  /** Child processes, docker and lib/*.py for the screens; fakes in tests. */
  runner: ProcessRunner
  docker: Docker
  python: PythonBridge
  paths: Paths
  /** Hands the real terminal to an interactive command (nano, a shell); resolves with its exit code. */
  openTerminal(cmd: string[]): Promise<number>
  /** Mod summary and server name of one instance (files plus lib/config_parser.py). */
  loadDetails(inst: Instance): Promise<InstanceDetails>
  /** Opens a screen of the Bash TUI on the real terminal; resolves with its exit code. */
  openLegacy(action: LegacyAction, inst?: Instance, modId?: string): Promise<number>
  /** Mod list logic of one instance (files, lib/*.py, Steam, docker exec). */
  modService(inst: Instance): ModService
  /** CPU and memory of a running instance until the handle is stopped. */
  watchStats(inst: Instance, onSample: (sample: StatsSample) => void): StreamHandle
  /** BattlEye RCON of one instance (lib/be_rcon.py in its container). */
  rcon(inst: Instance): RconClient
  /** Steam display name of a Steam64 ID (public profile), the last digits when offline. */
  steamName(id: string): Promise<string>
  /** Published manager image this UI runs from (dayz-manager release mode), null in a git checkout. */
  release: string | null
  /** Leaves the UI; the launcher reads the exit code (RESTART_EXIT_CODE: update and start again). */
  quit(code?: number): void
}

const AppContext = createContext<AppDeps>()

export const AppProvider = AppContext.Provider

export function useApp(): AppDeps {
  const deps = useContext(AppContext)
  if (!deps) throw new Error("useApp needs an AppProvider")
  return deps
}
