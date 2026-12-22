// Half a cell of a surface above or below it: "▄" on the row above, "▀" on
// the row below, in the surface color. The other half shows what lies behind,
// so a panel or button looks like a padded block instead of a text line.
import { useScreenSize } from "./size"

const TOP = "▄"
const BOTTOM = "▀"
const ROOMY_ROWS = 32 // below this the half rows cost more space than they are worth

/** True when the terminal is tall enough for half row edges. */
export function useRoomy(): () => boolean {
  const size = useScreenSize()
  return () => size().height >= ROOMY_ROWS
}

/** One row of half blocks. Without width it fills its parent: the text sits
 *  absolute, so its length never widens the layout. */
export function Edge(props: { side: "top" | "bottom"; color: string; width?: number }) {
  const size = useScreenSize()
  const glyphs = () => (props.side === "top" ? TOP : BOTTOM).repeat(props.width ?? size().width)
  return (
    <box height={1} width={props.width} flexShrink={0} overflow="hidden">
      <text position="absolute" left={0} top={0} fg={props.color} wrapMode="none">{glyphs()}</text>
    </box>
  )
}
