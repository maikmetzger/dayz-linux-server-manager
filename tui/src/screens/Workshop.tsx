// Steam Workshop browser. Port of workshop_browser (lib/workshop.sh): search
// by title or author, sort, page through the results, open the details of a
// mod and add it to mods.txt together with the mods it needs (frameworks on
// top of the load order when wanted). The Mod Manager syncs them later.
import { createMemo, createResource, createSignal, Show } from "solid-js"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import { statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { buildModList, type ModType } from "../domain/mods"
import {
  DEFAULT_QUERY, SORTS, dateText, descriptionText, ratingText, sortLabel, WorkshopService,
  type WorkshopItem, type WorkshopQuery, type WorkshopRules,
} from "../domain/workshop"
import { Header } from "../ui/Header"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { useScreenSize } from "../ui/size"
import { theme } from "../ui/theme"
import { ModDetails } from "./ModDetails"

const COLUMNS: Column[] = [
  { title: "NAME", grow: 1 },
  { title: "RATING", width: 8 },
  { title: "SUBS", width: 12 },
  { title: "SIZE", width: 10 },
  { title: "UPDATED", width: 12 },
  { title: "STATE", width: 11 },
]
const CHROME_ROWS = 17 // header, query line, panel strip and edges, table head, detail lines, key bar
const MIN_ROWS = 5
const SUMMARY_NAMES = 3

export const TYPE_LABELS: Record<ModType, string> = {
  both: "Client+Server", client: "Client mod", server: "Server mod", disabled: "Disabled",
}

/** STATE cell: list state first, then what the rules know about the mod. */
export function stateCell(id: string, listed: Map<string, ModType>, rules: WorkshopRules): Cell {
  const type = listed.get(id)
  if (type) return type === "disabled" ? { text: "disabled", color: theme.dim } : { text: "in list", color: theme.ok }
  if (rules.conflicts.has(id)) return { text: "conflicts", color: theme.error }
  if (rules.frameworks.has(id)) return { text: "framework", color: theme.info }
  return { text: "" }
}

export function workshopRow(item: WorkshopItem, listed: Map<string, ModType>, rules: WorkshopRules): Cell[] {
  return [
    { text: item.name },
    { text: ratingText(item), color: theme.warn },
    { text: item.subscribers_f ?? "-", color: theme.dim },
    { text: item.size ?? "-", color: theme.dim },
    { text: dateText(item.updated), color: theme.dim },
    stateCell(item.id, listed, rules),
  ]
}

/** "A, B and 3 more" for the confirm text. */
export function namesSummary(names: string[]): string {
  if (names.length <= SUMMARY_NAMES) return names.join(", ")
  return `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`
}

export function Workshop(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const size = useScreenSize()
  const inst = props.instance
  const service = new WorkshopService(app.python, app.paths.rulesFile)
  const mods = app.modService(inst)
  const [query, setQuery] = createSignal<WorkshopQuery>({ ...DEFAULT_QUERY })
  const [selected, setSelected] = createSignal(0)
  const [details, setDetails] = createSignal<string>()
  const [busy, setBusy] = createSignal("")
  let clearCache = false

  const visible = () => Math.max(MIN_ROWS, size().height - CHROME_ROWS)
  const [results, { refetch }] = createResource(query, (q) => {
    const clear = clearCache
    clearCache = false
    setSelected(0)
    return service.search(q, visible(), clear)
  })
  const [listed, { refetch: reloadListed }] = createResource(async () => {
    const text = await mods.files.read()
    return new Map(buildModList(text.mods, text.server, new Map()).map((m) => [m.id, m.type]))
  })
  const [rules, { refetch: reloadRules }] = createResource(() => service.rules())

  const list = () => (results.error ? [] : results() ?? [])
  const current = () => list()[selected()]
  const noRules: WorkshopRules = { frameworks: new Set(), conflicts: new Set() }
  const rows = createMemo(() => list().map((i) => workshopRow(i, listed() ?? new Map(), rules() ?? noRules)))

  function update(change: Partial<WorkshopQuery>, clear = false) {
    clearCache = clear
    setQuery((q) => ({ ...q, page: 1, ...change }))
  }

  async function askText() {
    const text = await overlay.prompt(query().mode === "author" ? "Search by author" : "Search by title",
      "Words to search for at the Steam Workshop.", { initial: query().text })
    if (text !== null && text.trim()) update({ text: text.trim() }, true)
  }

  async function askSort() {
    const index = await overlay.choose("Sort", "Order of the results:", SORTS.map((s) => s.label))
    if (index !== null) update({ sort: SORTS[index]!.id }, true)
  }

  async function add(item: WorkshopItem | undefined) {
    if (!item) return
    if (listed()?.has(item.id)) return void (await overlay.alert("Already listed", `${item.name} is already in your list.`))
    setBusy(`Resolving what ${item.name} needs...`)
    let chain
    try {
      chain = await service.chain(item.id)
    } catch (error) {
      return void (await overlay.alert("Steam did not answer", errorText(error), "error"))
    } finally {
      setBusy("")
    }
    await reloadRules()
    const fresh = chain.filter((c) => !listed()?.has(c.id))
    if (fresh.length === 0) return void (await overlay.alert("Already listed", "This mod and what it needs are already in your list."))
    const names = fresh.map((c) => c.name)
    const text = fresh.length > 1
      ? `${item.name} needs other mods. Add ${fresh.length} mods: ${namesSummary(names)}?`
      : `Add ${item.name} to the mod list?`
    if (!(await overlay.confirm("Add mods", text, "Add", true))) return
    const frameworks = fresh.filter((c) => rules()?.frameworks.has(c.id))
    const top = frameworks.length && (await overlay.confirm("Frameworks",
      `Move the frameworks (${frameworks.map((f) => f.name).join(", ")}) to the top of the load order?`, "Move", true))
      ? frameworks.map((f) => f.id) : []
    try {
      const added = await mods.addMany(fresh.map((c) => c.id), top)
      await reloadListed()
      overlay.toast("Added", `${added.length} mod${added.length === 1 ? "" : "s"} in the list. Sync them in the Mod Manager.`)
    } catch (error) {
      await overlay.alert("Could not add", errorText(error), "error")
    }
  }

  useKeys((key) => {
    if (details()) return
    const count = list().length
    switch (key.name) {
      case "up": case "k": return void (count && setSelected((s) => (s - 1 + count) % count))
      case "down": case "j": return void (count && setSelected((s) => (s + 1) % count))
      case "home": return void setSelected(0)
      case "end": return void setSelected(Math.max(0, count - 1))
      case "right": case "n": return void (count && setQuery((q) => ({ ...q, page: q.page + 1 })))
      case "left": case "p": return void (query().page > 1 && setQuery((q) => ({ ...q, page: q.page - 1 })))
      case "return": return void add(current())
      case "o": case "space": return void (current() && setDetails(current()!.id))
      case "/": case "f": return void askText()
      case "s": return void askSort()
      case "m": return update({ mode: query().mode === "title" ? "author" : "title" })
      case "c": return update({ ...DEFAULT_QUERY }, true)
      case "r": return void refetch()
      case "escape": case "q": case "backspace": return props.onBack()
    }
  })

  const hints = (): KeyHint[] => [
    { key: "enter", label: "add" }, { key: "o", label: "details" }, { key: "/", label: "search" },
    { key: "s", label: "sort" }, { key: "m", label: query().mode === "title" ? "by author" : "by title" },
    { key: "←→", label: "page" }, { key: "c", label: "reset" }, { key: "q", label: "back" },
  ]

  const queryLine = () => {
    const q = query()
    return `${q.mode === "author" ? "author" : "title"} "${q.text}" · ${sortLabel(q.sort)} · page ${q.page}`
  }

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Workshop" status={statusLabel(app.store.statusOf(inst))} />
      <Show when={!details()} fallback={
        <Show when={details()} keyed>
          {(id) => (
            <ModDetails id={id} listedAs={listed()?.has(id) ? TYPE_LABELS[listed()!.get(id)!] : undefined}
              onAdd={() => { setDetails(undefined); void add(list().find((i) => i.id === id)) }}
              onBack={() => setDetails(undefined)} />
          )}
        </Show>
      }>
        <box flexDirection="column" flexGrow={1} padding={1}>
          <Panel title="Steam Workshop" hint={busy() || (results.loading ? "asking Steam..." : queryLine())} flexGrow={1} flexShrink={1}>
            <Show when={!results.error} fallback={
              <text fg={theme.error} wrapMode="word">Steam did not answer: {errorText(results.error)}. r tries again.</text>
            }>
              <Table columns={COLUMNS} rows={rows()} selected={list().length ? selected() : undefined} shrink
                emptyText={results.loading ? "Asking Steam..." : "Nothing found."}
                onSelect={setSelected} onActivate={(i) => { setSelected(i); setDetails(list()[i]?.id) }} />
            </Show>
            <box flexGrow={1} />
            <Show when={current()}>
              {(item) => (
                <box flexDirection="column" flexShrink={0}>
                  <text fg={theme.dim} wrapMode="none" truncate>
                    <span style={{ fg: theme.label }}>{item().name}</span>
                    {item().author ? ` by ${item().author}` : ""} · needs {item().dependency_names?.length
                      ? item().dependency_names!.join(", ") : "nothing"}
                  </text>
                  <text fg={theme.dim} wrapMode="none" truncate>{descriptionText(item()).replace(/>> ?/g, "").replace(/\s+/g, " ").slice(0, 300)}</text>
                </box>
              )}
            </Show>
          </Panel>
        </box>
        <KeyBar keys={hints()} />
      </Show>
    </box>
  )
}
