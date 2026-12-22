// Checklist of new CE files after a mod sync. Port of ce_link_files_dialog
// (lib/mod_config.sh): every file is checked at first, Space or a click
// toggles one, l links (or merges) the checked ones, Esc skips them all.
import { createSignal, Show } from "solid-js"
import { errorText } from "../app/errors"
import { useApp } from "../app/context"
import type { Instance } from "../domain/instances"
import { CeService, ceTypeLabel, isMergeOnly, type CeFile } from "../domain/ce"
import { KeyBar } from "../ui/KeyBar"
import { Panel } from "../ui/Panel"
import { Table, type Cell, type Column } from "../ui/Table"
import { useKeys } from "../ui/keys"
import { useOverlay } from "../ui/overlay"
import { theme } from "../ui/theme"

const COLUMNS: Column[] = [
  { title: "", width: 4 },
  { title: "MOD", grow: 1 },
  { title: "TYPE", width: 11 },
  { title: "FILE", grow: 1 },
  { title: "ACTION", width: 7 },
]

export function ceLinkRow(file: CeFile, checked: boolean): Cell[] {
  return [
    { text: checked ? "[x]" : "[ ]", color: checked ? theme.ok : theme.faint },
    { text: file.mod_name },
    { text: ceTypeLabel(file.ce_type), color: theme.dim },
    { text: file.filename, color: theme.dim },
    { text: isMergeOnly(file.ce_type) ? "merge" : "link", color: theme.dim },
  ]
}

export function CeLink(props: { instance: Instance; files: CeFile[]; onDone: () => void }) {
  const app = useApp()
  const overlay = useOverlay()
  const service = new CeService(app.python, props.instance.dir)
  const [checked, setChecked] = createSignal(props.files.map(() => true))
  const [row, setRow] = createSignal(0)
  const [busy, setBusy] = createSignal(false)

  const toggle = (i: number) => setChecked((list) => list.map((c, j) => (j === i ? !c : c)))
  const count = () => checked().filter(Boolean).length

  async function linkChecked() {
    if (busy()) return
    setBusy(true)
    let done = 0
    const failed: string[] = []
    try {
      for (const [i, file] of props.files.entries()) {
        if (!checked()[i]) continue
        try {
          if (isMergeOnly(file.ce_type)) {
            const clashes = await service.collisions(file)
            if (clashes && !(await overlay.confirm("Merge conflict",
              `${clashes} entr${clashes === 1 ? "y" : "ies"} of ${file.filename} exist in the mission already. Merge anyway? Duplicates can cause errors.`, "Merge"))) continue
          }
          await service.activate(file)
          done++
        } catch (error) {
          failed.push(`${file.filename}: ${errorText(error)}`)
        }
      }
    } finally {
      setBusy(false)
    }
    if (failed.length) await overlay.alert("Some files were not linked", failed.join("\n"), "error")
    if (done) overlay.toast("CE files linked", `${done} file${done === 1 ? "" : "s"} active after the next restart.`)
    props.onDone()
  }

  useKeys((key) => {
    const n = props.files.length
    switch (key.name) {
      case "up": case "k": return void setRow((r) => (r - 1 + n) % n)
      case "down": case "j": return void setRow((r) => (r + 1) % n)
      case "space": case "return": return toggle(row())
      case "a": return void setChecked((list) => list.map(() => !list.every(Boolean)))
      case "l": return void linkChecked()
      case "escape": case "q": return props.onDone()
    }
  })

  return (
    <box flexDirection="column" flexGrow={1}>
      <box flexDirection="column" flexGrow={1} padding={1} gap={1}>
        <Panel title="New CE files" hint={busy() ? "linking..." : `${count()} of ${props.files.length} checked`} flexShrink={1}>
          <text fg={theme.dim} wrapMode="word">
            The sync brought loot and event files of mods. Linked files are copied to CustomCE and listed in
            cfgeconomycore.xml; presets and groups are merged into the mission file.
          </text>
          <Table columns={COLUMNS} rows={props.files.map((f, i) => ceLinkRow(f, checked()[i]!))} selected={row()} shrink
            onSelect={setRow} onActivate={(i) => { setRow(i); toggle(i) }} />
          <Show when={props.files[row()]}>
            {(file) => <text fg={theme.faint} wrapMode="none" truncate>{file().file_path}</text>}
          </Show>
        </Panel>
      </box>
      <KeyBar keys={[
        { key: "space", label: "check" }, { key: "a", label: "all" },
        { key: "l", label: count() ? `link ${count()}` : "link", color: count() ? theme.ok : undefined },
        { key: "esc", label: "skip" },
      ]} />
    </box>
  )
}

/** Unlinks or unmerges the active CE files of one mod before it is removed, asking per file
 *  (cleanup_mod_ce_files). Returns how many were removed. */
export async function cleanupModCeFiles(
  service: CeService, files: CeFile[], modId: string,
  confirm: (title: string, message: string, yes: string, defaultYes: boolean) => Promise<boolean>,
): Promise<{ removed: number; failed: string[] }> {
  let removed = 0
  const failed: string[] = []
  for (const file of files.filter((f) => f.mod_id === modId && f.status === "linked")) {
    const verb = isMergeOnly(file.ce_type) ? "Unmerge" : "Unlink"
    if (!(await confirm(`${verb} CE file`, `${verb} ${file.filename}?`, verb, true))) continue
    try {
      await service.deactivate(file)
      removed++
    } catch (error) {
      failed.push(`${file.filename}: ${errorText(error)}`)
    }
  }
  return { removed, failed }
}
