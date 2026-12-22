// Admin tools of one instance. Port of admin_tools_menu (lib/admin_config.sh):
// its three entries (players, ban list, passwords) became tabs.
import { createSignal, Match, Switch } from "solid-js"
import { statusLabel } from "../domain/docker"
import type { Instance } from "../domain/instances"
import { useApp } from "../app/context"
import { Header } from "../ui/Header"
import type { KeyHint } from "../ui/KeyBar"
import { useKeys } from "../ui/keys"
import { nextTab, Tabs, type TabItem } from "../ui/Tabs"
import { BansPane } from "./BansPane"
import { PasswordsPane } from "./PasswordsPane"
import { PlayersPane } from "./PlayersPane"

const TABS: TabItem[] = [
  { id: "players", label: "Players" },
  { id: "bans", label: "Ban list" },
  { id: "passwords", label: "Passwords" },
]

export function AdminTools(props: { instance: Instance; onBack: () => void }) {
  const app = useApp()
  const inst = props.instance
  const rcon = app.rcon(inst)
  const [tab, setTab] = createSignal("players")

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
      <Header instance={inst.name} title="Admin tools" status={statusLabel(app.store.statusOf(inst))} />
      <box height={1} flexShrink={0} />
      <Tabs items={TABS} active={tab()} onSelect={setTab} />
      <Switch>
        <Match when={tab() === "players"}><PlayersPane instance={inst} rcon={rcon} extraKeys={shared} /></Match>
        <Match when={tab() === "bans"}><BansPane instance={inst} rcon={rcon} extraKeys={shared} /></Match>
        <Match when={tab() === "passwords"}><PasswordsPane instance={inst} extraKeys={shared} /></Match>
      </Switch>
    </box>
  )
}
