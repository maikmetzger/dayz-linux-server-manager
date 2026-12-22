// A small history graph in one row: one block per sample, its height the value.
// The newest sample sits at the right edge; older ones are cut on the left.

const LEVELS = "▁▂▃▄▅▆▇█"

/** Values 0..max as block glyphs; max defaults to the largest value (at least 1). */
export function sparkline(values: number[], max?: number): string {
  const top = max ?? Math.max(1, ...values)
  return values.map((v) => {
    const ratio = Math.min(1, Math.max(0, v / top))
    return LEVELS[Math.round(ratio * (LEVELS.length - 1))]
  }).join("")
}

export function Sparkline(props: { values: number[]; max?: number; color: string }) {
  return (
    <box height={1} flexShrink={0} overflow="hidden">
      <text position="absolute" right={0} top={0} fg={props.color} wrapMode="none">{sparkline(props.values, props.max)}</text>
    </box>
  )
}
