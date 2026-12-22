// Settings editor without UI: read and write serverDZ.cfg / BEServer_x64.cfg
// through lib/config_parser.py, check values against the rules of
// settingsFields.ts. Port of config_category_editor / config_table_editor in
// lib/config.sh; the files are edited in the volume directly, so the server
// does not have to run (the Bash editor needs the container).
import { copyFile, stat } from "node:fs/promises"
import { join } from "node:path"
import type { PythonBridge } from "./python"
import type { SettingsFile } from "./settingsFields"

export class SettingsError extends Error {}

export type Rule =
  | { type: "int" | "float"; min?: number; max?: number }
  | { type: "bool" }
  | { type: "enum"; values: string[] }
  | { type: "string"; min?: number; max?: number }

/** "int:1-127" -> { type: "int", min: 1, max: 127 }; no rule means free text. */
export function parseRule(rule: string | undefined): Rule {
  if (!rule) return { type: "string" }
  const [type, range = ""] = rule.split(":", 2) as [string, string?]
  if (type === "bool") return { type: "bool" }
  if (type === "enum") return { type: "enum", values: range.split(",") }
  const match = /^(-?[\d.]+)-(-?[\d.]+)$/.exec(range)
  const bounds = match ? { min: Number(match[1]), max: Number(match[2]) } : {}
  if (type === "int" || type === "float") return { type, ...bounds }
  return { type: "string", ...bounds }
}

/** Hint for the edit prompt, as _cfg_validation_hint: "(1-127)", "(0 or 1)", "(Short,Full)". */
export function ruleHint(rule: string | undefined): string {
  if (!rule) return ""
  const [type, range] = rule.split(":", 2)
  if (type === "bool") return "(0 or 1)"
  if ((type === "int" || type === "float" || type === "enum") && range) return `(${range})`
  return ""
}

/** Why VALUE does not fit KEY, null when it does. Stricter than the Bash editor,
 *  which only warned about booleans: a wrong value here keeps the server from starting. */
export function checkValue(file: SettingsFile, key: string, value: string): string | null {
  if (file.format === "cfg" && /["\r\n]/.test(value)) return "Double quotes and line breaks are not allowed."
  if (file.format === "beserver" && (value === "" || /\s/.test(value))) return "The value must not be empty or contain spaces."
  const rule = parseRule(file.rules[key])
  const inRange = (n: number, r: { min?: number; max?: number }) =>
    (r.min === undefined || n >= r.min) && (r.max === undefined || n <= r.max)
  switch (rule.type) {
    case "bool":
      return value === "0" || value === "1" ? null : "Enter 0 or 1."
    case "enum":
      return rule.values.includes(value) ? null : `One of: ${rule.values.join(", ")}.`
    case "int":
    case "float": {
      const pattern = rule.type === "int" ? /^-?\d+$/ : /^-?\d+(\.\d+)?$/
      if (!pattern.test(value)) return rule.type === "int" ? "Enter a whole number." : "Enter a number."
      return inRange(Number(value), rule) ? null : `Between ${rule.min} and ${rule.max}.`
    }
    case "string":
      return inRange(value.length, rule) ? null
        : rule.min ? `${rule.min} to ${rule.max} characters.` : `At most ${rule.max} characters.`
  }
}

export function isSecretKey(key: string): boolean {
  return key.toLowerCase().includes("password")
}

/** Value column: passwords never shown, missing keys marked (as _cfg_editor_draw_row). */
export function displayValue(key: string, value: string | undefined): string {
  if (value === undefined) return "(not set)"
  if (value === "") return "(empty)"
  return isSecretKey(key) ? "********" : value
}

type ParserAnswer = { status: "ok"; data?: Record<string, string>; message?: string } | { status: "error"; message: string }

export class SettingsService {
  private backedUp = new Set<string>()

  constructor(private python: PythonBridge, private instanceDir: string) {}

  path(file: SettingsFile): string {
    return join(this.instanceDir, "data", "config", file.file)
  }

  async exists(file: SettingsFile): Promise<boolean> {
    try {
      return (await stat(this.path(file))).isFile()
    } catch {
      return false
    }
  }

  async read(file: SettingsFile): Promise<Record<string, string>> {
    const answer = await this.call(["getall", file.format, this.path(file)])
    return answer.data ?? {}
  }

  /** Writes one key. The first write of a session keeps the file as FILE.bak. */
  async write(file: SettingsFile, key: string, value: string): Promise<void> {
    const problem = checkValue(file, key, value)
    if (problem) throw new SettingsError(`${key}: ${problem}`)
    const path = this.path(file)
    if (!this.backedUp.has(path)) {
      await copyFile(path, `${path}.bak`)
      this.backedUp.add(path)
    }
    await this.call(["set", file.format, path, key, value])
  }

  private async call(args: string[]): Promise<ParserAnswer & { status: "ok" }> {
    const res = await this.python.run("config_parser.py", args)
    let answer: ParserAnswer
    try {
      answer = JSON.parse(res.stdout) as ParserAnswer
    } catch {
      throw new SettingsError(res.stderr.trim() || `config_parser.py exited with ${res.code}`)
    }
    if (answer.status !== "ok") throw new SettingsError(answer.message)
    return answer
  }
}
