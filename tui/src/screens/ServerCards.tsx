// Dashboard cards of the main menu: CPU, memory, uptime and mods at a glance.
// CPU and memory come live from `docker stats` while the server runs.
import { createEffect, createSignal, For, onCleanup, type JSX } from "solid-js"
import { statusLabel, type ContainerStatus } from "../domain/docker"
import type { Instance } from "../domain/instances"
import type { ModSummary } from "../domain/mods"
import { compactSize, uptimeShort, type StatsSample } from "../domain/stats"
import { useApp } from "../app/context"
import { Sparkline } from "../ui/Sparkline"
import { CARD_MIN_WIDTH, StatCard } from "../ui/StatCard"
import { statusColor, statusDot, theme } from "../ui/theme"

const HISTORY = 60 // samples kept for the sparklines, about a minute
const NO_VALUE = "-"
const CPU_WARN = 70 // percent of one core
const CPU_HIGH = 90
const PERCENT_MAX = 100
const CARD_GAP = 2 // columns between two cards
const MIN_CARDS = 2 // fewer than this: no cards at all

/** How many cards fit next to each other in the given columns; 0 when fewer than MIN_CARDS fit. */
export function cardsThatFit(columns: number, total: number): number {
  const fit = Math.floor((columns + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP))
  return fit < MIN_CARDS ? 0 : Math.min(fit, total)
}

/** Samples of `docker stats` while running() holds; empty otherwise. */
export function createStatsFeed(inst: Instance, running: () => boolean): () => StatsSample[] {
  const app = useApp()
  const [samples, setSamples] = createSignal<StatsSample[]>([])
  createEffect(() => {
    setSamples([])
    if (!running()) return
    const handle = app.watchStats(inst, (sample) => setSamples((list) => [...list, sample].slice(-HISTORY)))
    onCleanup(() => handle.stop())
  })
  return samples
}

export function cpuColor(cpu: number): string {
  return cpu >= CPU_HIGH ? theme.error : cpu >= CPU_WARN ? theme.warn : theme.ok
}

function Note(props: { text: string; color?: string }) {
  return <text fg={props.color ?? theme.faint} wrapMode="none" truncate>{props.text}</text>
}

export type ServerCardsProps = {
  status: ContainerStatus
  running: boolean
  samples: StatsSample[]
  mods?: ModSummary
  /** Width of the row; cards that do not fit are left out, the most important ones first. */
  columns: number
}

export function ServerCards(props: ServerCardsProps) {
  const last = () => props.samples.at(-1)
  const label = () => statusLabel(props.status)
  const idle = () => (props.running ? "reading..." : "server stopped")

  const cpuValue = () => (last() ? `${Math.round(last()!.cpu)}%` : NO_VALUE)
  const cpus = () => props.samples.map((s) => s.cpu)
  const average = () => Math.round(cpus().reduce((a, b) => a + b, 0) / Math.max(1, cpus().length))

  const modsFooter = () => {
    const mods = props.mods
    if (!mods) return <Note text="loading..." />
    if (mods.needsSync) return <Note text="sync needed" color={theme.warn} />
    if (mods.updateCount) return <Note text={`${mods.updateCount} updates`} color={theme.info} />
    return <Note text="up to date" color={theme.ok} />
  }

  const cards: (() => JSX.Element)[] = [
    () => <StatCard label="CPU" value={cpuValue()} color={last() ? cpuColor(last()!.cpu) : theme.faint}
        detail={last() ? `avg ${average()}%` : undefined}
        footer={last()
          ? <Sparkline values={cpus()} max={Math.max(PERCENT_MAX, ...cpus())} color={theme.dim} />
          : <Note text={idle()} />} />,
    () => <StatCard label="Memory" value={last() ? compactSize(last()!.memUsed) : NO_VALUE} color={last() ? theme.text : theme.faint}
        detail={last() ? `of ${last()!.memLimit}` : undefined}
        footer={last()
          ? <Sparkline values={props.samples.map((s) => s.memPercent)} max={PERCENT_MAX} color={theme.dim} />
          : <Note text={idle()} />} />,
    () => <StatCard label="Uptime" value={uptimeShort(props.status.text) ?? NO_VALUE}
        color={props.running ? theme.text : theme.faint}
        footer={<Note text={`${statusDot(label())} ${label()}`} color={statusColor(label())} />} />,
    () => <StatCard label="Mods" value={props.mods ? String(props.mods.enabled) : NO_VALUE}
        color={props.mods ? theme.text : theme.faint}
        detail={props.mods ? `of ${props.mods.mods.length}` : undefined} footer={modsFooter()} />,
  ]
  const shown = () => cards.slice(0, cardsThatFit(props.columns, cards.length))

  return (
    <box flexDirection="row" columnGap={CARD_GAP} flexShrink={0}>
      <For each={shown()}>{(card) => card()}</For>
    </box>
  )
}
