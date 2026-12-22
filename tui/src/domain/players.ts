// Online players and bans of one instance. Port of lib/players.sh: the
// session bookkeeping and the ban records stay in lib/player_manager.py and
// lib/ban_manager.py, RCON does kick/say/loadbans, bans.txt is edited inside
// the server container with the values passed as arguments (never in a script).
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { firstLine } from "./docker"
import type { Instance } from "./instances"
import type { ProcessRunner } from "./process"
import type { PythonBridge } from "./python"
import type { PlayersResult, RconClient } from "./rcon"

const FIELD_SEP = "\x1f" // lib/rowfmt.py: bash reads rows with IFS=$'\x1f'
const DEFAULT_MAX_PLAYERS = 60
const BANS_TXT = "/dayz/serverfiles/battleye/bans.txt" // DAYZ_CONTAINER_BANS_TXT in lib/constants.sh
const PERMANENT = -1 // BAN_PERMANENT_MARKER: bans.txt expiry column, and "no expiry" in minutes
const MINUTES = { m: 1, h: 60, d: 60 * 24 } as const

export type PlayerRow = { id: string; name: string; ping: string; guid: string; minutes: number; joined: string }

export type BanRow = { guid: string; name: string; reason: string; minutes: number; bannedAt: string; expires: string }

export type BanDuration = { minutes: number; human: string }

export function stateDir(inst: Instance): string {
  return join(inst.dir, "data", "state", "players")
}

/** maxPlayers of serverDZ.cfg, 60 when missing (get_max_players). */
export function parseMaxPlayers(cfg: string): number {
  const match = /maxPlayers\s*=\s*(\d+)/.exec(cfg)
  return match ? Number(match[1]) : DEFAULT_MAX_PLAYERS
}

export async function readMaxPlayers(inst: Instance): Promise<number> {
  try {
    return parseMaxPlayers(await readFile(join(inst.dir, "data", "config", "serverDZ.cfg"), "utf8"))
  } catch {
    return DEFAULT_MAX_PLAYERS
  }
}

/** Minutes on the server as "3h05m" or "12m" (_players_time_str). */
export function timeText(minutes: number): string {
  if (minutes < 60) return `${minutes}m`
  return `${Math.floor(minutes / 60)}h${String(minutes % 60).padStart(2, "0")}m`
}

/** "30m", "2h", "7d" or perm/permanent; null for anything else (ban_player_dialog never
 *  turns a typo into a permanent ban). */
export function parseBanDuration(input: string): BanDuration | null {
  const text = input.trim().toLowerCase()
  if (text === "perm" || text === "permanent") return { minutes: PERMANENT, human: "permanent" }
  const match = /^(\d+)([mhd])$/.exec(text)
  if (!match || Number(match[1]) === 0) return null
  const count = Number(match[1])
  const unit = match[2] as keyof typeof MINUTES
  const human = `${count} ${{ m: "minutes", h: "hours", d: "days" }[unit]}`
  return { minutes: count * MINUTES[unit], human }
}

/** ISO time as "YYYY-MM-DD HH:MM", "Never" for never (_bans_date_str). */
export function banDateText(value: string): string {
  if (value === "never") return "Never"
  if (!value || value === "-" || value === "null") return "-"
  return value.replace("T", " ").replace("Z", "").slice(0, 16)
}

export function banDurationText(minutes: number): string {
  return minutes > 0 ? `${minutes}m` : "Permanent"
}

function rows(text: string): string[][] {
  return text.split("\n").filter((line) => line.trim()).map((line) => line.split(FIELD_SEP))
}

/** One row per player with join time and minutes online; records sessions and drops departed players. */
export async function syncPlayers(python: PythonBridge, inst: Instance, players: PlayersResult, now = Date.now()): Promise<PlayerRow[]> {
  const sessions = join(stateDir(inst), "sessions.json")
  const res = await python.run("player_manager.py",
    ["session", "--file", sessions, "--action", "sync", "--now", String(Math.floor(now / 1000))], JSON.stringify(players))
  if (res.code !== 0) throw new Error(`player_manager.py: ${firstLine(res.stderr) || `exit ${res.code}`}`)
  return rows(res.stdout).filter((r) => r[0]).map(([id = "", name = "", ping = "", guid = "", minutes = "0", joined = "?"]) =>
    ({ id, name, ping, guid, minutes: Number(minutes) || 0, joined }))
}

export async function listBans(python: PythonBridge, inst: Instance): Promise<BanRow[]> {
  const res = await python.run("ban_manager.py", ["--file", join(stateDir(inst), "bans.json"), "list", "--rows"])
  if (res.code !== 0) throw new Error(`ban_manager.py: ${firstLine(res.stdout) || firstLine(res.stderr) || `exit ${res.code}`}`)
  return rows(res.stdout).filter((r) => r[0] || r[1]).map(([guid = "", name, reason, minutes, bannedAt, expires]) => ({
    guid, name: name || "Unknown", reason: reason || "-", minutes: Number(minutes) || 0,
    bannedAt: bannedAt || "-", expires: expires || "never",
  }))
}

export type BanOutcome = { warnings: string[] }

export class PlayerError extends Error {}

/** Kick, message, ban and unban of one instance; every step reports what really happened. */
export class PlayerAdmin {
  constructor(
    private runner: ProcessRunner,
    private python: PythonBridge,
    private rcon: RconClient,
    private inst: Instance,
    private dockerBin = "docker",
  ) {}

  /** say to everybody, formatted like send_message_dialog. */
  async message(playerName: string, text: string): Promise<void> {
    const result = await this.rcon.action("say", ["--message", `[Admin → ${playerName}]: ${text}`])
    if (!result.success) throw new PlayerError(result.error ?? "Unknown error")
  }

  /** BattlEye kicks by name; there is no reason field. */
  async kick(playerName: string): Promise<void> {
    const result = await this.rcon.action("kick", ["--player-name", playerName])
    if (!result.success) throw new PlayerError(result.error ?? "Unknown error")
  }

  /** Kick, GUID into bans.txt, loadBans, then the record that lets a timed ban expire. */
  async ban(player: { name: string; guid: string }, duration: BanDuration, reason: string): Promise<BanOutcome> {
    if (!player.guid) {
      throw new PlayerError(`'${player.name}' has no verified GUID yet (still in lobby). Wait until the player is in game, then ban.`)
    }
    const warnings: string[] = []
    const kicked = await this.rcon.action("kick", ["--player-name", player.name]).catch(() => null)
    if (!kicked?.success) warnings.push("kick failed, the player may still be connected")
    await this.containerShell('printf "%s\\n" "$1" >> "$2"', [`${player.guid} ${PERMANENT}`, BANS_TXT],
      "Could not write bans.txt inside the container. Is it running?")
    const reloaded = await this.rcon.action("loadbans").catch(() => null)
    if (!reloaded?.success) warnings.push("loadBans failed, the ban applies after the next server restart")
    const durationArg = duration.minutes > 0 ? `${duration.minutes}m` : "perm"
    const res = await this.python.run("ban_manager.py", ["--file", join(stateDir(this.inst), "bans.json"), "add",
      "--guid", player.guid, "--name", player.name, "--reason", reason, "--duration", durationArg])
    if (res.code !== 0) {
      const error = jsonError(res.stdout) ?? (firstLine(res.stderr) || `exit ${res.code}`)
      throw new PlayerError(`GUID written to bans.txt, but the ban record could not be saved: ${error}. Without the record this ban will NOT expire automatically.`)
    }
    return { warnings }
  }

  /** Record out of bans.json, line out of bans.txt, loadBans; a warning when only the reload failed. */
  async unban(guid: string): Promise<BanOutcome> {
    if (!guid) throw new PlayerError("This ban record has no GUID, so nothing can be removed from bans.txt. Remove the entry from bans.json by hand.")
    await this.python.run("ban_manager.py", ["--file", join(stateDir(this.inst), "bans.json"), "remove", "--guid", guid])
    // only lines whose first field is exactly the GUID (safe_container_remove_line)
    await this.containerShell(`[ -f "$2" ] || exit 0; awk -v key="$1" '$1 != key' "$2" > "$2.tmp" && mv "$2.tmp" "$2"`,
      [guid, BANS_TXT], "Could not update bans.txt inside the container. Is it running?")
    const reloaded = await this.rcon.action("loadbans").catch(() => null)
    return { warnings: reloaded?.success ? [] : ["loadBans failed, the change applies after the next server restart"] }
  }

  /** sh -c SCRIPT with the values as $1, $2: they never become part of the script. */
  private async containerShell(script: string, args: string[], failure: string): Promise<void> {
    const res = await this.runner.run([this.dockerBin, "exec", this.inst.container, "sh", "-c", script, "_", ...args])
    if (res.code !== 0) throw new PlayerError(failure)
  }
}

function jsonError(text: string): string | null {
  try {
    return (JSON.parse(text.trim().split("\n").at(-1) ?? "") as { error?: string }).error ?? null
  } catch {
    return null
  }
}
