// Selection movement for lists with separators and disabled rows. Pure, so it is tested without a renderer.

export type Selectable = { separator?: boolean; disabled?: boolean }

export function isSelectable(item: Selectable | undefined): boolean {
  return !!item && !item.separator && !item.disabled
}

export function firstSelectable(items: Selectable[]): number {
  const index = items.findIndex(isSelectable)
  return index < 0 ? 0 : index
}

export function lastSelectable(items: Selectable[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (isSelectable(items[i])) return i
  return 0
}

/** Next selectable index in direction delta (+1 / -1), wrapping around; stays put when nothing else is selectable. */
export function moveSelection(items: Selectable[], index: number, delta: 1 | -1): number {
  const count = items.length
  if (count === 0) return 0
  for (let step = 1; step <= count; step++) {
    const next = (((index + delta * step) % count) + count) % count
    if (isSelectable(items[next])) return next
  }
  return index
}

/** A selection that still points at a selectable row after the list changed. */
export function clampSelection(items: Selectable[], index: number): number {
  if (isSelectable(items[index])) return index
  const below = items.findIndex((item, i) => i > index && isSelectable(item))
  return below >= 0 ? below : lastSelectable(items)
}
