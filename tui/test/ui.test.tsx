import { afterEach, expect, test } from "bun:test"
import { testRender } from "@opentui/solid"
import { createSignal, Show } from "solid-js"
import { Confirm } from "../src/ui/Confirm"
import { Dialog } from "../src/ui/Dialog"
import { Header } from "../src/ui/Header"
import { KeyProvider, useKeys } from "../src/ui/keys"
import { createMenuState, Menu, separator, type MenuItem } from "../src/ui/Menu"
import { Table } from "../src/ui/Table"
import { tick } from "./fakes"

type Setup = Awaited<ReturnType<typeof testRender>>
let current: Setup | undefined

async function show(node: () => any, width = 60, height = 14) {
  current = await testRender(() => <KeyProvider>{node()}</KeyProvider>, { width, height })
  await current.renderOnce()
  return current
}

async function frame(t: Setup) {
  await tick()
  await t.renderOnce()
  return t.captureCharFrame()
}

afterEach(() => {
  current?.renderer.destroy()
  current = undefined
})

test("dialog wraps long text inside its panel (Bash TUI overflowed here)", async () => {
  const words = "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running on this machine?"
  const t = await show(() => <Dialog title="Error" message={words} kind="error" onClose={() => {}} />, 50, 16)
  const text = await frame(t)
  const lines = text.split("\n")
  const strip = lines.findIndex((line) => line.includes("ERROR") && line.includes("ESC"))
  const left = lines[strip]!.indexOf("ERROR") - 1 // strip padding
  const right = lines[strip]!.indexOf("ESC") + "ESC".length + 1
  expect(right - left).toBeLessThanOrEqual(Math.floor(50 * 0.9)) // Overlay: 90% of the terminal
  const inside = lines.slice(strip + 1).filter((line) => line.trim() && !line.includes("ENTER"))
  for (const line of inside) {
    expect(line.length - line.trimStart().length).toBeGreaterThan(left)
    expect(line.trimEnd().length).toBeLessThan(right)
  }
  const flat = inside.join(" ").replace(/\s+/g, " ")
  expect(flat).toContain("Is the docker daemon running on this machine?")
})

test("confirm answers y, n, Esc and Enter (default No)", async () => {
  const answers: boolean[] = []
  const [open, setOpen] = createSignal(true)
  const t = await show(() => (
    <Show when={open()}>
      <Confirm title="Stop" message="Stop alpha?" onAnswer={(yes) => { answers.push(yes); setOpen(false); setOpen(true) }} />
    </Show>
  ))
  await t.mockInput.pressKey("y")
  await t.mockInput.pressKey("n")
  await t.mockInput.pressEnter()
  await t.mockInput.pressArrow("left")
  await t.mockInput.pressEnter()
  expect(answers).toEqual([true, false, false, true])
})

test("a dialog takes the keys; the menu below does not see Enter", async () => {
  const selected: string[] = []
  const [dialog, setDialog] = createSignal(true)
  function Screen() {
    const items = (): MenuItem[] => [{ id: "a", label: "First" }, separator("s"), { id: "b", label: "Second" }]
    const menu = createMenuState(items, (item) => selected.push(item.id))
    useKeys((key) => void menu.handleKey(key))
    return <Menu state={menu} />
  }
  const t = await show(() => (
    <>
      <Screen />
      <Show when={dialog()}><Dialog title="Hi" message="Read me" onClose={() => setDialog(false)} /></Show>
    </>
  ))
  await t.mockInput.pressEnter()
  expect(dialog()).toBe(false)
  expect(selected).toEqual([])
  await t.mockInput.pressArrow("down")
  await t.mockInput.pressEnter()
  expect(selected).toEqual(["b"])
})

test("menu, header and table snapshot", async () => {
  function Screen() {
    const menu = createMenuState(() => [
      { id: "a", label: "Start server" },
      separator("s"),
      { id: "b", label: "Mod Manager", tag: "[SYNC NEEDED]" },
      { id: "c", label: "Disabled", disabled: true },
    ], () => {})
    return (
      <box flexDirection="column" width="100%">
        <Header title="DayZ" instance="alpha" status="RUNNING" needsSync busy="restart" />
        <Menu state={menu} />
        <Table columns={[{ title: "Name", grow: 1 }, { title: "Status", width: 10 }]}
          rows={[[{ text: "alpha" }, { text: "RUNNING" }], [{ text: "a-very-long-instance-name-that-is-cut" }, { text: "STOPPED" }]]}
          selected={1} />
      </box>
    )
  }
  const t = await show(() => <Screen />, 44, 12)
  expect(await frame(t)).toMatchSnapshot()
})

test("confirm buttons answer a click, a click beside the dialog answers No", async () => {
  const answers: boolean[] = []
  const t = await show(() => <Confirm title="Remove" message="Sure?" onAnswer={(yes) => answers.push(yes)} />, 60, 20)
  const lines = (await frame(t)).split("\n")
  const y = lines.findIndex((line) => line.includes("YES"))
  await t.mockMouse.click(lines[y]!.indexOf("YES"), y)
  await t.mockMouse.click(0, 0)
  expect(answers).toEqual([true, false])
})
