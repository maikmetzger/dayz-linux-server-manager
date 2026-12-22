// Pick one of a few options in a dialog: arrows and Enter, the mouse, or the
// number key of an entry. Esc cancels (null).
import { Overlay } from "./Dialog"
import { useKeys } from "./keys"
import { createMenuState, Menu, type MenuItem } from "./Menu"
import { theme } from "./theme"

export type ChoiceProps = {
  title: string
  message: string
  options: string[]
  onAnswer: (index: number | null) => void
}

const NUMBER_KEYS = 9 // 1..9 pick an entry directly

export function Choice(props: ChoiceProps) {
  const items = (): MenuItem[] => props.options.map((label, i) =>
    ({ id: String(i), label, tag: i < NUMBER_KEYS ? String(i + 1) : undefined, tagColor: theme.faint }))
  const menu = createMenuState(items, (item) => props.onAnswer(Number(item.id)))
  useKeys((key) => {
    if (menu.handleKey(key)) return
    if (key.name === "escape") return props.onAnswer(null)
    const number = Number(key.name)
    if (Number.isInteger(number) && number >= 1 && number <= Math.min(NUMBER_KEYS, props.options.length)) {
      props.onAnswer(number - 1)
    }
  })
  return (
    <Overlay title={props.title} keys={[{ key: "enter", label: "choose" }, { key: "esc", label: "cancel" }]}
      onDismiss={() => props.onAnswer(null)}>
      <text fg={theme.text} wrapMode="word">{props.message}</text>
      {/* as tall as its entries: a scrollbox alone takes all the height it can get */}
      <box height={props.options.length} flexShrink={1}>
        <Menu state={menu} />
      </box>
    </Overlay>
  )
}
