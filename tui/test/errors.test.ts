import { expect, test } from "bun:test"
import { onAppError, reportAppError } from "../src/app/errors"

test("errors reported before the overlay exists are replayed, later ones go straight through", () => {
  const seen: unknown[] = []
  reportAppError(new Error("early"))
  const off = onAppError((e) => seen.push((e as Error).message))
  reportAppError(new Error("late"))
  off()
  expect(seen).toEqual(["early", "late"])
})
