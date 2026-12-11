// Bridge to the stdlib Python modules in lib/: argv and stdin in, JSON out.
import { join } from "node:path"
import type { ProcessRunner } from "./process"
import { firstLine } from "./docker"

export class PythonError extends Error {}

export class PythonBridge {
  constructor(private runner: ProcessRunner, private libDir: string, private python = "python3") {}

  async run(script: string, args: string[] = [], stdin?: string) {
    return this.runner.run([this.python, join(this.libDir, script), ...args], { stdin })
  }

  /** Runs a module that prints one JSON document. Throws PythonError on exit code or bad JSON. */
  async json<T>(script: string, args: string[] = [], stdin?: string): Promise<T> {
    const res = await this.run(script, args, stdin)
    if (res.code !== 0) throw new PythonError(`${script}: ${firstLine(res.stderr) || `exit ${res.code}`}`)
    try {
      return JSON.parse(res.stdout) as T
    } catch {
      throw new PythonError(`${script}: no JSON in output`)
    }
  }
}

type ConfigAnswer = { status: "ok"; value?: string } | { status: "error"; message: string }

/** One value of a CFG/JSON/XML config through lib/config_parser.py; null when missing or unreadable. */
export async function readConfigValue(
  bridge: PythonBridge, format: "cfg" | "json" | "xml", path: string, key: string,
): Promise<string | null> {
  try {
    const answer = await bridge.json<ConfigAnswer>("config_parser.py", ["get", format, path, key])
    return answer.status === "ok" && answer.value !== undefined ? answer.value : null
  } catch {
    return null
  }
}
