// Screens that are not ported yet run in the Bash TUI. The renderer hands the
// terminal over (suspend), bash runs one screen, then the renderer takes it back.
import { join } from "node:path"

/** Bash screens the new UI still opens: "install" for the installer and steps of
 *  run_mod_action in server-manager.sh (ce-cleanup takes a mod ID). Every main menu
 *  entry has a native screen; run_main_action stays for `--action` from the shell. */
export type LegacyAction = "install" | "ce-link" | "ce-cleanup" | "modular-loot"

export interface TerminalOwner {
  suspend(): Promise<void>
  resume(): Promise<void>
}

export type InteractiveSpawn = (cmd: string[]) => Promise<number>

/** Runs a command on the real terminal (inherited stdio) and waits for it. */
export const spawnInteractive: InteractiveSpawn = async (cmd) => {
  try {
    const proc = Bun.spawn(cmd, { stdin: "inherit", stdout: "inherit", stderr: "inherit" })
    return await proc.exited
  } catch {
    return 127
  }
}

export function legacyCommand(appDir: string, action: LegacyAction, instance?: string, modId?: string): string[] {
  const cmd = ["bash", join(appDir, "server-manager.sh"), "--action", action]
  if (instance) cmd.push("--instance", instance)
  if (modId) cmd.push("--mod", modId)
  return cmd
}

/** Exit code of the Bash screen. The renderer is resumed even when bash fails. */
export async function runLegacyScreen(
  terminal: TerminalOwner, cmd: string[], spawn: InteractiveSpawn = spawnInteractive,
): Promise<number> {
  await terminal.suspend()
  try {
    return await spawn(cmd)
  } finally {
    await terminal.resume()
  }
}
