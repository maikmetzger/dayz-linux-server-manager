// App state as Solid signals. Docker events update the container status in
// the background, so every screen shows the live state without a key press.
import { createSignal } from "solid-js"
import { MISSING, type ComposeAction, type ContainerStatus, type Docker } from "../domain/docker"
import type { Instance } from "../domain/instances"
import type { RunResult, StreamHandle } from "../domain/process"

export type StoreDeps = {
  docker: Docker
  scanInstances: () => Promise<Instance[]>
  /** Delay before re-reading `docker ps` after an event burst (start emits several events). */
  eventDebounceMs?: number
  /** Wait before restarting `docker events` when it ends (daemon restart). */
  reconnectMs?: number
}

const LOG_LIMIT = 300 // lines of action output kept per instance
const DEFAULT_DEBOUNCE_MS = 150
const DEFAULT_RECONNECT_MS = 2000

export type ManagerStore = ReturnType<typeof createManagerStore>

export function createManagerStore(deps: StoreDeps) {
  const [instances, setInstances] = createSignal<Instance[]>([])
  const [statuses, setStatuses] = createSignal<Map<string, ContainerStatus>>(new Map())
  const [dockerError, setDockerError] = createSignal("")
  /** Running task per instance: a compose action or another long step ("update"). */
  const [busy, setBusy] = createSignal<Record<string, string>>({})
  const [logs, setLogs] = createSignal<Record<string, string[]>>({})
  const [loaded, setLoaded] = createSignal(false)

  const statusOf = (inst: Instance) => statuses().get(inst.container) ?? MISSING
  const logOf = (inst: Instance) => logs()[inst.name] ?? []
  const busyOf = (inst: Instance) => busy()[inst.name]

  async function refreshStatuses() {
    try {
      setStatuses(await deps.docker.listDayz())
      setDockerError("")
    } catch (err) {
      setDockerError(err instanceof Error ? err.message : String(err))
    }
  }

  async function refresh() {
    setInstances(await deps.scanInstances())
    await refreshStatuses()
    setLoaded(true)
  }

  function appendLog(name: string, line: string) {
    setLogs((all) => ({ ...all, [name]: [...(all[name] ?? []), line].slice(-LOG_LIMIT) }))
  }

  function setBusyFor(name: string, action: string | undefined) {
    setBusy((all) => {
      const next = { ...all }
      if (action) next[name] = action
      else delete next[name]
      return next
    })
  }

  /** Runs a long step of one instance with its output in the instance log; false when it failed
   *  or another step is still running. */
  async function runTask(inst: Instance, label: string, step: (onLine: (line: string) => void) => Promise<RunResult>): Promise<boolean> {
    if (busyOf(inst)) return false
    setBusyFor(inst.name, label)
    setLogs((all) => ({ ...all, [inst.name]: [] }))
    try {
      const res = await step((line) => appendLog(inst.name, line))
      appendLog(inst.name, res.code === 0 ? `Done: ${label}` : `Failed: ${label} (exit ${res.code})`)
      return res.code === 0
    } finally {
      setBusyFor(inst.name, undefined)
      await refreshStatuses()
    }
  }

  /** Runs start/stop/restart; returns false when it failed or another action is still running. */
  function runAction(inst: Instance, action: ComposeAction): Promise<boolean> {
    return runTask(inst, action, (onLine) => deps.docker.compose(inst.dir, action, onLine))
  }

  /** Follows `docker events` until the returned function is called. */
  function watch(): () => void {
    let handle: StreamHandle | undefined
    let stopped = false
    let pending: ReturnType<typeof setTimeout> | undefined
    const onEvent = () => {
      if (pending) return
      pending = setTimeout(() => {
        pending = undefined
        void refreshStatuses()
      }, deps.eventDebounceMs ?? DEFAULT_DEBOUNCE_MS)
    }
    const connect = () => {
      handle = deps.docker.watchEvents(onEvent)
      void handle.done.then(() => {
        if (stopped) return
        setTimeout(() => {
          if (stopped) return
          void refreshStatuses()
          connect()
        }, deps.reconnectMs ?? DEFAULT_RECONNECT_MS)
      })
    }
    connect()
    return () => {
      stopped = true
      if (pending) clearTimeout(pending)
      handle?.stop()
    }
  }

  return { instances, statuses, dockerError, loaded, statusOf, logOf, busyOf, refresh, refreshStatuses, runAction, runTask, watch }
}
