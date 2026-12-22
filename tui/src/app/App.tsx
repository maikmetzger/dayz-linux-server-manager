// Root component: key routing, dialogs and the two screens.
import { createSignal, Match, onCleanup, onMount, Switch } from "solid-js"
import type { Instance } from "../domain/instances"
import { KeyProvider } from "../ui/keys"
import { theme } from "../ui/theme"
import { OverlayProvider } from "../ui/overlay"
import { AdminTools } from "../screens/AdminTools"
import { InstanceSelect } from "../screens/InstanceSelect"
import { MainMenu } from "../screens/MainMenu"
import { Logs } from "../screens/Logs"
import { Loot } from "../screens/Loot"
import { ModConfigs } from "../screens/ModConfigs"
import { ModManager } from "../screens/ModManager"
import { Workshop } from "../screens/Workshop"
import { RconConsole } from "../screens/RconConsole"
import { ServerControl } from "../screens/ServerControl"
import { Settings } from "../screens/Settings"
import { BESERVER, SERVERDZ } from "../domain/settingsFields"
import { Wipe } from "../screens/Wipe"
import { AppProvider, useApp, type AppDeps } from "./context"

/** Native screens of one instance; the main menu opens them by this key. */
export type InstanceScreen = "mods" | "logs" | "control" | "wipe" | "console" | "admin" | "settings" | "rcon-settings" | "mod-configs" | "loot" | "workshop"

/** Which screen is open; screens of one instance carry it. */
export type Route = { screen: "select" } | { screen: "main" | InstanceScreen; inst: Instance }

function Screens() {
  const app = useApp()
  const [route, setRoute] = createSignal<Route>({ screen: "select" })
  const instanceRoute = (screen: "main" | InstanceScreen) => {
    const r = route()
    return r.screen === screen && "inst" in r ? r.inst : undefined
  }

  onMount(() => {
    void app.store.refresh()
    const stop = app.store.watch()
    onCleanup(stop)
  })

  const toSelect = () => {
    setRoute({ screen: "select" })
    void app.store.refresh()
  }

  return (
    <Switch>
      <Match when={instanceRoute("main")} keyed>
        {(inst) => <MainMenu instance={inst} onBack={toSelect} onOpen={(screen) => setRoute({ screen, inst })} />}
      </Match>
      <Match when={instanceRoute("mods")} keyed>
        {(inst) => <ModManager instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("logs")} keyed>
        {(inst) => <Logs instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("control")} keyed>
        {(inst) => <ServerControl instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("wipe")} keyed>
        {(inst) => <Wipe instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("console")} keyed>
        {(inst) => <RconConsole instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("admin")} keyed>
        {(inst) => <AdminTools instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("settings")} keyed>
        {(inst) => <Settings instance={inst} file={SERVERDZ} title="Server settings" onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("rcon-settings")} keyed>
        {(inst) => <Settings instance={inst} file={BESERVER} title="RCON settings" onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("workshop")} keyed>
        {(inst) => <Workshop instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("loot")} keyed>
        {(inst) => <Loot instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={instanceRoute("mod-configs")} keyed>
        {(inst) => <ModConfigs instance={inst} onBack={() => setRoute({ screen: "main", inst })} />}
      </Match>
      <Match when={route().screen === "select"}>
        <InstanceSelect onOpen={(inst) => setRoute({ screen: "main", inst })} />
      </Match>
    </Switch>
  )
}

export function App(props: { deps: AppDeps }) {
  return (
    <AppProvider value={props.deps}>
      <KeyProvider>
        <OverlayProvider>
          <box flexDirection="column" width="100%" height="100%" backgroundColor={theme.background}>
            <Screens />
          </box>
        </OverlayProvider>
      </KeyProvider>
    </AppProvider>
  )
}
