// Root component: key routing, dialogs and the two screens.
import { createSignal, Match, onCleanup, onMount, Switch } from "solid-js"
import type { Instance } from "../domain/instances"
import { KeyProvider } from "../ui/keys"
import { OverlayProvider } from "../ui/overlay"
import { InstanceSelect } from "../screens/InstanceSelect"
import { MainMenu } from "../screens/MainMenu"
import { AppProvider, useApp, type AppDeps } from "./context"

function Screens() {
  const app = useApp()
  const [current, setCurrent] = createSignal<Instance>()

  onMount(() => {
    void app.store.refresh()
    const stop = app.store.watch()
    onCleanup(stop)
  })

  return (
    <Switch>
      <Match when={current()} keyed>
        {(inst) => <MainMenu instance={inst} onBack={() => { setCurrent(undefined); void app.store.refresh() }} />}
      </Match>
      <Match when={!current()}>
        <InstanceSelect onOpen={setCurrent} />
      </Match>
    </Switch>
  )
}

export function App(props: { deps: AppDeps }) {
  return (
    <AppProvider value={props.deps}>
      <KeyProvider>
        <OverlayProvider>
          <box flexDirection="column" width="100%" height="100%">
            <Screens />
          </box>
        </OverlayProvider>
      </KeyProvider>
    </AppProvider>
  )
}
