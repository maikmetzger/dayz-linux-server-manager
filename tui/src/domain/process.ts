// Child processes without blocking the UI. Everything that calls docker,
// python or bash goes through a ProcessRunner, so tests can swap in a fake.

export type RunResult = { code: number; stdout: string; stderr: string }

export type RunOptions = {
  cwd?: string
  stdin?: string
  env?: Record<string, string | undefined>
  /** Called for every stdout and stderr line while the process runs. */
  onLine?: (line: string) => void
}

export type StreamHandle = {
  stop(): void
  /** Exit code once the process ended (stopped or crashed). */
  done: Promise<number>
}

export interface ProcessRunner {
  run(cmd: string[], opts?: RunOptions): Promise<RunResult>
  /** Long running command (docker events), one callback per stdout line. */
  stream(cmd: string[], onLine: (line: string) => void): StreamHandle
}

/** Reads a byte stream to the end, reporting each complete line on the way. */
export async function readLines(
  stream: ReadableStream<Uint8Array> | null | undefined,
  onLine?: (line: string) => void,
): Promise<string> {
  if (!stream) return ""
  const decoder = new TextDecoder()
  let text = ""
  let pending = ""
  for await (const chunk of stream) {
    const part = decoder.decode(chunk, { stream: true })
    text += part
    if (!onLine) continue
    pending += part
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ""
    for (const line of lines) onLine(line)
  }
  const tail = decoder.decode()
  text += tail
  pending += tail
  if (onLine && pending) onLine(pending)
  return text
}

function mergedEnv(extra?: Record<string, string | undefined>) {
  return extra ? { ...process.env, ...extra } : process.env
}

export const bunRunner: ProcessRunner = {
  async run(cmd, opts = {}) {
    let proc
    try {
      proc = Bun.spawn(cmd, {
        cwd: opts.cwd,
        env: mergedEnv(opts.env),
        stdin: opts.stdin === undefined ? "ignore" : new TextEncoder().encode(opts.stdin),
        stdout: "pipe",
        stderr: "pipe",
      })
    } catch (err) {
      // Missing binary or cwd: report like a failed command instead of throwing
      return { code: 127, stdout: "", stderr: String(err) }
    }
    const [stdout, stderr, code] = await Promise.all([
      readLines(proc.stdout, opts.onLine),
      readLines(proc.stderr, opts.onLine),
      proc.exited,
    ])
    return { code, stdout, stderr }
  },

  stream(cmd, onLine) {
    let proc: ReturnType<typeof Bun.spawn> | undefined
    try {
      proc = Bun.spawn(cmd, { stdout: "pipe", stderr: "ignore", stdin: "ignore" })
    } catch {
      return { stop() {}, done: Promise.resolve(127) }
    }
    void readLines(proc.stdout as ReadableStream<Uint8Array>, onLine).catch(() => {})
    // done follows the process, not the pipe: a grandchild may keep the pipe open
    const spawned = proc
    return { stop: () => spawned.kill(), done: spawned.exited }
  },
}
