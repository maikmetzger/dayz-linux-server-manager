// Logs of one instance. Port of log_browser_menu: the live container output
// and the server's log files (RPT, ADM, script logs) in data/profile, as tabs.
import { createSignal, Match, Switch } from "solid-js"
import { join } from "node:path"
import { statusLabel } from "../domain/docker"
import { containerLogCommand } from "../domain/files"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import type { KeyHint } from "../ui/KeyBar"
import { useKeys } from "../ui/keys"
import { nextTab, Tabs, type TabItem } from "../ui/Tabs"
import { FileBrowser } from "./FileBrowser"
import { LogPane } from "./LogPane"

const CONTAINER_TAIL = 100 // lines of history before following, as in the Bash TUI

const TABS: TabItem[] = [
  { id: "container", label: "Container log" },
  { id: "files", label: "Server log files" },
]

export function Logs(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const inst = props.instance
  const [tab, setTab] = createSignal("container")

  // keys the tabs pass on (they handle their own first)
  useKeys((key) => {
    if (key.name === "tab") return setTab((t) => nextTab(TABS, t, key.shift ? -1 : 1))
    const index = Number(key.name) - 1
    if (TABS[index]) return setTab(TABS[index]!.id)
    if (key.name === "escape" || key.name === "q") props.onBack()
  })

  const shared: KeyHint[] = [{ key: "tab", label: "switch" }, { key: "q", label: "back" }]

  return (
    <box flexDirection="column" flexGrow={1}>
      <Header instance={inst.name} title="Logs" status={statusLabel(app.store.statusOf(inst))} />
      <box height={1} flexShrink={0} />
      <Tabs items={TABS} active={tab()} onSelect={setTab} />
      <Switch>
        <Match when={tab() === "container"}>
          <LogPane title="Container log" command={containerLogCommand("docker", inst.container, CONTAINER_TAIL)} stderr
            emptyText="No output yet. Is the container created?" extraKeys={shared} />
        </Match>
        <Match when={tab() === "files"}>
          <FileBrowser root={join(inst.dir, "data", "profile")} title="Server log files" extraKeys={shared} />
        </Match>
      </Switch>
    </box>
  )
}
