// Config files the mods keep in the server profile. Port of mod_config_browser
// (lib/mod_config.sh): the top level lists the mod folders (no storage, cache
// or user folders), inside every file; Enter edits a file in nano with a
// backup first, as the Bash screen does.
import { join } from "node:path"
import { statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import { useKeys } from "../ui/keys"
import { FileBrowser } from "./FileBrowser"

/** Folders of the profile that are not mod configs (ignore pattern of mod_config_browser). */
export const NOT_MOD_CONFIG = /^(storage_.*|DataCache|users)$/

export function ModConfigs(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const inst = props.instance

  // the browser passes on esc at its top folder, and q
  useKeys((key) => {
    if (key.name === "escape" || key.name === "q") props.onBack()
  })

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Mod configs" status={statusLabel(app.store.statusOf(inst))} />
      <FileBrowser root={join(inst.dir, "data", "profile")} title="Mod configs" rootMode="folders" mode="all"
        ignore={NOT_MOD_CONFIG} enterEdits extraKeys={[{ key: "q", label: "back" }]} />
    </box>
  )
}
