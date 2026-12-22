// Modular Loot: every CE file the enabled mods ship, with its link/merge
// state. Port of modular_loot_dashboard (lib/mod_config.sh): l links or
// unlinks (merges or unmerges), i ignores, Enter edits, b browses the mod
// folder, r rolls the linked copy back, d deletes it. The work is in
// domain/ce.ts; the scan is lib/ce_scanner.py.
import { createResource, createSignal, Match, Show, Switch } from "solid-js"
import { stat } from "node:fs/promises"
import { join } from "node:path"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import { CeService, ceTypeLabel, isMergeOnly, LOCAL_MOD_ID, type CeFile } from "../domain/ce"
import type { Instance } from "../domain/instances"
import { LootService } from "../domain/loot"
import { KeyBar } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"
import { FileBrowser } from "./FileBrowser"
import { TypesEditor } from "./TypesEditor"

const COLUMNS: Column[] = [
  { title: "STATE", width: 10 },
  { title: "", width: 2 },
  { title: "TYPE", width: 11 },
  { title: "MOD", grow: 1 },
  { title: "FILE", grow: 1 },
]

/** State word of a file: linked/merged, ignored, or not yet. */
export function stateText(file: CeFile): { text: string; color: string } {
  const merge = isMergeOnly(file.ce_type)
  if (file.status === "linked") return { text: merge ? "merged" : "linked", color: theme.ok }
  if (file.ignored) return { text: "ignored", color: theme.faint }
  return { text: merge ? "unmerged" : "unlinked", color: theme.warn }
}

export function modularRow(file: CeFile): Cell[] {
  const state = stateText(file)
  const dim = file.ignored && file.status !== "linked"
  return [
    state,
    // a linked copy that differs from the mod's file (merge tracking compares the snapshot)
    { text: file.modified ? "*" : "", color: theme.warn },
    { text: ceTypeLabel(file.ce_type), color: theme.dim },
    { text: file.mod_id === LOCAL_MOD_ID ? "local file" : file.mod_name, color: dim ? theme.faint : undefined },
    { text: file.filename, color: dim ? theme.faint : theme.dim },
  ]
}

export function ModularLoot(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const inst = props.instance
  const service = app.modService(inst)
  const ce = new CeService(app.python, inst.dir)
  const loot = new LootService(app.python)
  const [files, { refetch }] = createResource(() => service.ceFiles(false), { initialValue: [] })
  const [row, setRow] = createSignal(0)
  const [busy, setBusy] = createSignal("")
  const [browse, setBrowse] = createSignal<{ dir: string; title: string }>()
  const [editing, setEditing] = createSignal<string>()

  const list = () => files() ?? []
  const current = () => list()[Math.min(row(), list().length - 1)]

  /** Runs one action on the selected file; errors go to a dialog, the list is scanned again. */
  async function act(label: string, run: (file: CeFile) => Promise<void>) {
    const file = current()
    if (!file || busy()) return
    setBusy(label)
    try {
      await run(file)
    } catch (error) {
      await overlay.alert(`${file.filename}`, errorText(error), "error")
    } finally {
      setBusy("")
      await refetch()
    }
  }

  const toggleLink = () => act("working...", async (file) => {
    const merge = isMergeOnly(file.ce_type)
    if (file.status === "linked") {
      const verb = merge ? "Unmerge" : "Unlink"
      const what = merge ? `Remove the entries of ${file.mod_name} from the mission's ${ceTypeLabel(file.ce_type)}?` : `Unlink ${file.filename} of ${file.mod_name}?`
      if (!(await overlay.confirm(verb, what, verb, true))) return
      await ce.deactivate(file)
      return overlay.toast(merge ? "Unmerged" : "Unlinked", `${file.filename} is off after the next restart.`)
    }
    const verb = merge ? "Merge" : "Link"
    const what = merge ? `Merge the entries of ${file.filename} into the mission's ${ceTypeLabel(file.ce_type)}?` : `Link ${file.filename} of ${file.mod_name}?`
    if (!(await overlay.confirm(verb, what, verb, true))) return
    if (file.ignored) await ce.setIgnored(file, false)
    if (merge) {
      const clashes = await ce.collisions(file)
      if (clashes && !(await overlay.confirm("Merge conflict",
        `${clashes} entr${clashes === 1 ? "y exists" : "ies exist"} in the mission already. Merge anyway? Duplicates can cause errors.`, "Merge"))) return
    }
    if (merge) await ce.merge(file)
    else {
      // a copy left by an earlier unlink may hold edits: keep it unless asked (register_modular_loot)
      let keepCopy = false
      if (await Bun.file(await ce.linkTarget(file)).exists()) {
        const pick = await overlay.choose("Copy exists", `CustomCE has a copy of ${file.filename} already, maybe with your edits.`,
          ["Keep my copy", "Replace it with the mod's file"])
        if (pick === null) return
        keepCopy = pick === 0
      }
      await ce.link(file, keepCopy)
    }
    overlay.toast(merge ? "Merged" : "Linked", `${file.filename} is active after the next restart.`)
  })

  const toggleIgnore = () => act("saving...", async (file) => {
    if (file.status === "linked") return void (await overlay.alert("Linked file", "A linked file cannot be ignored. Unlink it first.", "info"))
    await ce.setIgnored(file, !file.ignored)
  })

  const edit = () => act("opening...", async (file) => {
    const target = await ce.editTarget(file)
    if (!(await Bun.file(target).exists())) throw new Error(`File not found: ${target}`)
    // the rollback list shows these: every edit of a linked copy can be undone
    if (target !== file.file_path) await ce.backup(target, "edit")
    if (await loot.isTypes(target)) return void setEditing(target)
    await app.openTerminal(["nano", target])
  })

  const rollback = () => act("loading...", async (file) => {
    if (file.status !== "linked" || isMergeOnly(file.ce_type)) {
      return void (await overlay.alert("Rollback", "Only linked copies have backups.", "info"))
    }
    const target = await ce.copyPath(file)
    const backups = await ce.backups(target)
    if (!backups.length) return void (await overlay.alert("Rollback", `No backups of ${ce.linkedAs(file)} yet. One is saved before every edit.`, "info"))
    const pick = await overlay.choose(`Rollback ${ce.linkedAs(file)}`, "Which state should the linked copy go back to?",
      backups.map((b) => `${b.when}  ${b.reason}`))
    if (pick === null) return
    const backup = backups[pick]!
    if (!(await overlay.confirm("Restore", `Restore the state of ${backup.when}? The current file is saved first.`, "Restore"))) return
    await ce.restore(backup, target)
    overlay.toast("Restored", `${ce.linkedAs(file)} is back to ${backup.when}.`)
  })

  const remove = () => act("deleting...", async (file) => {
    if (isMergeOnly(file.ce_type)) return void (await overlay.alert("Delete", "Merged entries have no copy. Unmerge them with l.", "info"))
    const name = ce.linkedAs(file)
    if (!(await overlay.confirm("Delete linked copy", `Delete ${name} from CustomCE and its entry in cfgeconomycore.xml? The mod's own file stays.`, "Delete"))) return
    overlay.toast("Deleted", `${await ce.deleteCopy(file)} is gone.`)
  })

  async function browseMod() {
    const file = current()
    if (!file) return
    if (file.mod_id === LOCAL_MOD_ID) return void (await overlay.alert("Browse", "Local files have no mod folder.", "info"))
    const dir = join(await service.files.workshopDir(), file.mod_id)
    if (!(await stat(dir).then((s) => s.isDirectory(), () => false))) {
      return void (await overlay.alert("Browse", `Mod folder not found: @${file.mod_id}`, "error"))
    }
    setBrowse({ dir, title: file.mod_name })
  }

  useKeys((key) => {
    if (editing()) return
    if (browse()) {
      // the browser passes esc at its top folder, and q
      if (key.name === "escape" || key.name === "q") setBrowse(undefined)
      return
    }
    const n = list().length
    switch (key.name) {
      case "up": case "k": return void (n && setRow((r) => (r - 1 + n) % n))
      case "down": case "j": return void (n && setRow((r) => (r + 1) % n))
      case "home": return void setRow(0)
      case "end": return void setRow(Math.max(0, n - 1))
      case "return": return void edit()
      case "l": return void toggleLink()
      case "i": return void toggleIgnore()
      case "b": return void browseMod()
      case "r": return void rollback()
      case "d": case "delete": return void remove()
      case "escape": case "q": case "backspace": return props.onBack()
    }
  })

  const linked = () => list().filter((f) => f.status === "linked").length

  return (
    <Switch fallback={
      <box flexDirection="column" flexGrow={1}>
        <box flexDirection="column" flexGrow={1} padding={1} gap={1}>
          <Panel title="Modular loot" flexShrink={1}
            hint={busy() || (files.loading ? "scanning mods..." : `${list().length} files · ${linked()} active`)}>
            <Table columns={COLUMNS} rows={list().map(modularRow)} selected={row()} shrink
              emptyText={files.loading ? "" : "No CE files in the enabled mods."}
              onSelect={setRow} onActivate={(i) => { setRow(i); void edit() }} />
            <Show when={current()}>
              {(file) => (
                <text fg={theme.faint} wrapMode="none" truncate>
                  {(file().modified ? "* the linked copy differs from the mod's file · " : "") +
                    (file().mod_id === LOCAL_MOD_ID ? file().file_path : `@${file().mod_id} · ${file().file_path}`)}
                </text>
              )}
            </Show>
          </Panel>
        </box>
        <KeyBar keys={[
          { key: "l", label: current()?.status === "linked" ? (isMergeOnly(current()!.ce_type) ? "unmerge" : "unlink") : (current() && isMergeOnly(current()!.ce_type) ? "merge" : "link") },
          { key: "i", label: current()?.ignored ? "unignore" : "ignore" },
          { key: "enter", label: "edit" }, { key: "b", label: "browse" },
          { key: "r", label: "rollback" }, { key: "d", label: "delete" }, { key: "q", label: "back" },
        ]} />
      </box>
    }>
      <Match when={editing()} keyed>
        {(path) => <TypesEditor path={path} onBack={() => { setEditing(undefined); void refetch() }} />}
      </Match>
      <Match when={browse()} keyed>
        {(b) => <FileBrowser root={b.dir} title={`@${b.title}`} mode="all" extraKeys={[{ key: "q", label: "back" }]} />}
      </Match>
    </Switch>
  )
}
