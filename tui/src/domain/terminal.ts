// Interactive programs (nano, a shell in the container) need the real terminal:
// the renderer lets go of it (suspend), the program runs, the renderer takes it back.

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

/** Exit code of the program. The renderer is resumed even when the program fails. */
export async function runInTerminal(
  terminal: TerminalOwner, cmd: string[], spawn: InteractiveSpawn = spawnInteractive,
): Promise<number> {
  await terminal.suspend()
  try {
    return await spawn(cmd)
  } finally {
    await terminal.resume()
  }
}
