// types.xml editor. Port of config_xml_editor (lib/types.sh): one row per
// item with nominal, min, lifetime and restock next to the vanilla value,
// filters by name, category, usage and tier, details of the selected item
// below. Enter picks a field and edits it; a changed value shows in yellow.
import { createMemo, createResource, createSignal, Show } from "solid-js"
import { basename } from "node:path"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import {
  checkLootValue, LOOT_FIELD_LABELS, LOOT_FIELDS, LootService, setFlags,
  type LootField, type LootFilter, type LootItem,
} from "../domain/loot"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { useScreenSize } from "../ui/size"
import { theme } from "../ui/theme"

const COLUMNS: Column[] = [
  { title: "NAME", grow: 1 },
  { title: "NOMINAL", width: 14 },
  { title: "MIN", width: 14 },
  { title: "LIFETIME", width: 20 },
  { title: "RESTOCK", width: 14 },
  { title: "CATEGORY", width: 14 },
]
const CHROME_ROWS = 19 // header, panel strip and edges, filter line, table head, detail lines, key bar
const MIN_ROWS = 5
const PAGE = 10

/** "value (vanilla)", yellow when the value differs from the vanilla copy. */
function valueCell(value: string, vanilla: string): Cell {
  return { text: `${value} (${vanilla})`, color: value !== vanilla ? theme.warn : undefined }
}

export function typesRow(item: LootItem): Cell[] {
  return [
    { text: item.name },
    valueCell(item.nominal, item.nominal_v),
    valueCell(item.min, item.min_v),
    valueCell(item.lifetime, item.lifetime_v),
    valueCell(item.restock, item.restock_v),
    { text: item.category || "-", color: theme.dim },
  ]
}

/** Filter summary for the panel hint, empty without filters. */
export function filterText(filter: LootFilter): string {
  return [
    filter.name && `name "${filter.name}"`, filter.category && `category ${filter.category}`,
    filter.usage && `usage ${filter.usage}`, filter.tier && `tier ${filter.tier}`,
  ].filter(Boolean).join(" · ")
}

export function TypesEditor(props: { path: string; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const loot = new LootService(app.python)
  const size = useScreenSize()
  const [filter, setFilter] = createSignal<LootFilter>({})
  const [selected, setSelected] = createSignal(0)
  const [offset, setOffset] = createSignal(0)

  const [meta] = createResource(async () => {
    await loot.ensureVanilla(props.path)
    return loot.metadata(props.path)
  })
  const [items, { refetch }] = createResource(
    () => (meta.state === "ready" ? { ...filter() } : undefined),
    (f) => loot.query(props.path, f),
  )
  const failure = () => (meta.error ?? items.error) as unknown

  const list = () => items() ?? []
  const current = () => list()[selected()]
  const visible = () => Math.max(MIN_ROWS, size().height - CHROME_ROWS)
  const rows = createMemo(() => list().slice(offset(), offset() + visible()).map(typesRow))

  /** Moves the selection and scrolls the window so it stays visible. */
  function select(index: number) {
    const count = list().length
    if (!count) return
    const next = Math.max(0, Math.min(count - 1, index))
    setSelected(next)
    if (next < offset()) setOffset(next)
    else if (next >= offset() + visible()) setOffset(next - visible() + 1)
  }

  function applyFilter(next: LootFilter) {
    setFilter(next)
    setSelected(0)
    setOffset(0)
  }

  async function pick(title: string, options: string[] | undefined, key: keyof LootFilter) {
    if (!options?.length) return overlay.toast(`No ${key} values`, basename(props.path), "info")
    const index = await overlay.choose(title, "Show only items with:", ["all", ...options])
    if (index === null) return
    applyFilter({ ...filter(), [key]: index === 0 ? undefined : options[index - 1] })
  }

  async function askName() {
    const name = await overlay.prompt("Filter by name", "Part of the class name, empty for all.", { initial: filter().name ?? "" })
    if (name !== null) applyFilter({ ...filter(), name: name.trim() || undefined })
  }

  async function edit(item: LootItem | undefined) {
    if (!item) return
    const fieldIndex = await overlay.choose(`Edit ${item.name}`, "Which value?", LOOT_FIELDS.map((f) =>
      `${LOOT_FIELD_LABELS[f].padEnd(9)} ${item[f].padEnd(8)} vanilla ${item[`${f}_v` as const]}`))
    if (fieldIndex === null) return
    const field: LootField = LOOT_FIELDS[fieldIndex]!
    const value = await overlay.prompt(`${item.name}: ${LOOT_FIELD_LABELS[field]}`,
      `Vanilla ${item[`${field}_v` as const]}. Whole number.`, {
        initial: item[field],
        validate: (v) => checkLootValue(item, field, v.trim()),
      })
    if (value === null || value.trim() === item[field]) return
    try {
      await loot.update(props.path, item, field, value.trim())
      overlay.toast("Saved", `${item.name} ${field} = ${value.trim()} (applies after a restart)`)
    } catch (error) {
      await overlay.alert("Could not save", errorText(error), "error")
    }
    await refetch()
  }

  useKeys((key) => {
    switch (key.name) {
      case "up": case "k": return select(selected() - 1)
      case "down": case "j": return select(selected() + 1)
      case "pageup": return select(selected() - PAGE)
      case "pagedown": return select(selected() + PAGE)
      case "home": return select(0)
      case "end": return select(list().length - 1)
      case "return": case "e": return void edit(current())
      case "/": case "f": return void askName()
      case "c": return void pick("Category", meta()?.categories, "category")
      case "u": return void pick("Usage", meta()?.usages, "usage")
      case "t": return void pick("Tier", meta()?.tiers, "tier")
      case "x": return void (filterText(filter()) && applyFilter({}))
      case "r": return void refetch()
      case "escape": case "q": case "backspace": return props.onBack()
    }
  })

  const hints = (): KeyHint[] => [
    { key: "enter", label: "edit" }, { key: "/", label: "name" }, { key: "c", label: "category" },
    { key: "u", label: "usage" }, { key: "t", label: "tier" },
    ...(filterText(filter()) ? [{ key: "x", label: "clear" }] : []),
    { key: "q", label: "back" },
  ]

  const summary = () => {
    const count = list().length
    const text = filterText(filter())
    return text ? `${count} found · ${text}` : `${count} items`
  }

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="column" flexGrow={1} padding={1}>
        <Panel title={basename(props.path)} hint={items.loading ? "reading..." : summary()} flexGrow={1} flexShrink={1}>
          <Show when={!failure()} fallback={<text fg={theme.error}>Cannot read {basename(props.path)}: {errorText(failure())}</text>}>
            <Table columns={COLUMNS} rows={rows()} selected={list().length ? selected() - offset() : undefined} shrink
              emptyText={items.loading ? "Reading..." : filterText(filter()) ? "Nothing matches the filter." : "No items."}
              onSelect={(i) => select(offset() + i)} onActivate={(i) => { select(offset() + i); void edit(current()) }} />
            <box flexGrow={1} />
            <Show when={current()}>
              {(item) => (
                <box flexDirection="column" flexShrink={0}>
                  <text fg={theme.dim} wrapMode="none" truncate>
                    <span style={{ fg: theme.label }}>{item().name} </span>
                    category {item().category || "-"} · usage {item().usages || "-"} · tiers {item().tiers || "-"}
                  </text>
                  <text fg={theme.dim} wrapMode="none" truncate>
                    flags {setFlags(item().flags).join(", ") || "none"} · vanilla {item().nominal_v}/{item().min_v}/{item().lifetime_v}/{item().restock_v}
                    {list().length > visible() ? ` · ${selected() + 1}/${list().length}` : ""}
                  </text>
                </box>
              )}
            </Show>
          </Show>
        </Panel>
      </box>
      <KeyBar keys={hints()} />
    </box>
  )
}
