import { expect, test } from "bun:test"
import { clampSelection, firstSelectable, lastSelectable, moveSelection } from "../src/ui/nav"

const items = [{ separator: true }, {}, { disabled: true }, {}, { separator: true }]

test("moving skips separators and disabled rows and wraps", () => {
  expect(moveSelection(items, 1, 1)).toBe(3)
  expect(moveSelection(items, 3, 1)).toBe(1)
  expect(moveSelection(items, 1, -1)).toBe(3)
})

test("first and last selectable", () => {
  expect(firstSelectable(items)).toBe(1)
  expect(lastSelectable(items)).toBe(3)
  expect(firstSelectable([])).toBe(0)
})

test("clamp keeps a valid selection after the list shrank", () => {
  expect(clampSelection(items, 3)).toBe(3)
  expect(clampSelection(items, 2)).toBe(3)
  expect(clampSelection(items, 9)).toBe(3)
  expect(moveSelection([{}], 0, 1)).toBe(0)
})
