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

export type StreamOptions = {
  /** Also report stderr lines (docker logs writes the server's stderr there). */
  stderr?: boolean
}

export interface ProcessRunner {
  run(cmd: string[], opts?: RunOptions): Promise<RunResult>
  /** Long running command (docker events, logs), one callback per output line. */
  stream(cmd: string[], onLine: (line: string) => void, opts?: StreamOptions): StreamHandle
}

/** Reads a byte stream to the end, reporting each complete line on the way.
 *  keep = false returns "" and holds nothing: streams such as docker events
 *  or docker stats run for the whole session. */
export async function readLines(
  stream: ReadableStream<Uint8Array> | null | undefined,
  onLine?: (line: string) => void,
  keep = true,
): Promise<string> {
  if (!stream) return ""
  const decoder = new TextDecoder()
  let text = ""
  let pending = ""
  for await (const chunk of stream) {
    const part = decoder.decode(chunk, { stream: true })
    if (keep) text += part
    if (!onLine) continue
    pending += part
    const lines = pending.split(/\r?\n/)
    pending = lines.pop() ?? ""
    for (const line of lines) onLine(line)
  }
  const tail = decoder.decode()
  if (keep) text += tail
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

  stream(cmd, onLine, opts = {}) {
    let proc: ReturnType<typeof Bun.spawn> | undefined
    try {
      proc = Bun.spawn(cmd, { stdout: "pipe", stderr: opts.stderr ? "pipe" : "ignore", stdin: "ignore" })
    } catch {
      return { stop() {}, done: Promise.resolve(127) }
    }
    void readLines(proc.stdout as ReadableStream<Uint8Array>, onLine, false).catch(() => {})
    if (opts.stderr) void readLines(proc.stderr as ReadableStream<Uint8Array>, onLine, false).catch(() => {})
    // done follows the process, not the pipe: a grandchild may keep the pipe open
    const spawned = proc
    return { stop: () => spawned.kill(), done: spawned.exited }
  },
}
