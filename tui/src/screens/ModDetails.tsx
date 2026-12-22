// Steam Workshop details of one mod. Port of _view_mod_details (lib/workshop.sh):
// metadata on the left, the description on the right (paged), Enter adds the
// mod when the caller offers that. Used by the Workshop browser and the Mod
// Manager (add by ID, details of a listed mod).
import { createMemo, createResource, createSignal, For, Show } from "solid-js"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import { dateText, descriptionText, ratingText, steamUrl, WorkshopService } from "../domain/workshop"
import { KeyBar, type KeyHint } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { useKeys } from "../ui/keys"
import { useScreenSize } from "../ui/size"
import { theme } from "../ui/theme"

const META_WIDTH = 46
const LABEL_WIDTH = 12
const CHROME_ROWS = 12 // header, panel strip and edges, padding, key bar
const MAX_AUTHORS = 4

export type ModDetailsProps = {
  id: string
  /** Where the mod is in this instance's lists, e.g. "Client mod"; undefined when not listed. */
  listedAs?: string
  /** Offered as Enter "add" when set (and the mod is not listed). */
  onAdd?: () => void
  onBack: () => void
}

/** Text cut into lines of at most `width` columns at spaces (word wrap for the paged description). */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = []
  for (const paragraph of text.split("\n")) {
    let line = ""
    for (const word of paragraph.split(/ +/)) {
      if (!line) line = word
      else if (line.length + 1 + word.length <= width) line += ` ${word}`
      else {
        lines.push(line)
        line = word
      }
      while (line.length > width) {
        lines.push(line.slice(0, width))
        line = line.slice(width)
      }
    }
    lines.push(line)
  }
  while (lines.length && !lines.at(-1)!.trim()) lines.pop()
  return lines
}

function Field(props: { label: string; value: string; color?: string }) {
  return (
    <box flexDirection="row" height={1}>
      <text fg={theme.dim} width={LABEL_WIDTH} flexShrink={0}>{props.label}</text>
      <text fg={props.color ?? theme.text} wrapMode="none" truncate>{props.value}</text>
    </box>
  )
}

export function ModDetails(props: ModDetailsProps) {
  const app = useApp()
  const size = useScreenSize()
  const service = new WorkshopService(app.python, app.paths.rulesFile)
  const [item] = createResource(() => props.id, (id) => service.details(id))
  const [scroll, setScroll] = createSignal(0)

  const descWidth = () => Math.max(20, size().width - META_WIDTH - 12)
  const descHeight = () => Math.max(5, size().height - CHROME_ROWS)
  const lines = createMemo(() => (item() ? wrapText(descriptionText(item()!) || "No description.", descWidth()) : []))
  const maxScroll = () => Math.max(0, lines().length - descHeight())
  const page = (delta: number) => setScroll((s) => Math.max(0, Math.min(maxScroll(), s + delta)))
  const canAdd = () => !!props.onAdd && !props.listedAs && !!item()

  useKeys((key) => {
    switch (key.name) {
      case "up": case "k": return page(-1)
      case "down": case "j": return page(1)
      case "left": case "pageup": return page(-descHeight())
      case "right": case "pagedown": case "space": return page(descHeight())
      case "return": return void (canAdd() && props.onAdd!())
      case "escape": case "q": case "backspace": case "o": return props.onBack()
    }
  })

  const authors = () => (item()?.author ?? "Unknown").split(",").map((a) => a.trim()).filter(Boolean)
  const deps = () => item()?.dependency_names ?? item()?.dependencies ?? []
  const hints = (): KeyHint[] => [
    ...(canAdd() ? [{ key: "enter", label: "add to list" }] : []),
    ...(lines().length > descHeight() ? [{ key: "←→", label: "page" }] : []),
    { key: "esc", label: "back" },
  ]

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="row" flexGrow={1} padding={1} gap={1}>
        <Panel title="Mod" hint={props.id} width={META_WIDTH} flexShrink={0}>
          <Show when={!item.loading} fallback={<text fg={theme.faint}>Asking Steam...</text>}>
            <Show when={!item.error} fallback={<text fg={theme.error} wrapMode="word">{errorText(item.error)}</text>}>
              <Show when={item()} fallback={<text fg={theme.warn} wrapMode="word">Steam does not know mod {props.id}.</text>}>
                {(mod) => (
                  <box flexDirection="column">
                    <text fg={theme.selectedFg} wrapMode="word"><strong>{mod().name}</strong></text>
                    <box height={1} />
                    <For each={authors().slice(0, MAX_AUTHORS)}>
                      {(author, i) => <Field label={i() === 0 ? "Author" : ""} value={author} />}
                    </For>
                    <Show when={authors().length > MAX_AUTHORS}>
                      <Field label="" value={`and ${authors().length - MAX_AUTHORS} more`} color={theme.dim} />
                    </Show>
                    <Field label="Size" value={mod().size ?? "-"} />
                    <Field label="Subscribers" value={mod().subscribers_f ?? "-"} />
                    <Field label="Rating" value={`${ratingText(mod())} (${mod().rating_count ?? 0})`} color={theme.warn} />
                    <Field label="Updated" value={dateText(mod().updated)} />
                    <Field label="Released" value={dateText(mod().created)} />
                    <Field label="In list" value={props.listedAs ?? "no"} color={props.listedAs ? theme.ok : theme.dim} />
                    <Field label="Needs" value={deps().length ? `${deps().length} mod${deps().length === 1 ? "" : "s"}` : "nothing"} />
                    <For each={deps().slice(0, 6)}>{(dep) => <Field label="" value={`· ${dep}`} color={theme.dim} />}</For>
                    <box height={1} />
                    <text fg={theme.faint} wrapMode="char">{steamUrl(props.id)}</text>
                  </box>
                )}
              </Show>
            </Show>
          </Show>
        </Panel>
        <Panel title="Description" flexGrow={1} flexShrink={1}
          hint={lines().length > descHeight() ? `${Math.floor(scroll() / descHeight()) + 1}/${Math.ceil(lines().length / descHeight())}` : undefined}>
          <For each={lines().slice(scroll(), scroll() + descHeight())}>
            {(line) => <text fg={line.startsWith(">>") ? theme.accent : theme.text} wrapMode="none" truncate>{line.replace(/^>> ?/, "") || " "}</text>}
          </For>
        </Panel>
      </box>
      <KeyBar keys={hints()} />
    </box>
  )
}
