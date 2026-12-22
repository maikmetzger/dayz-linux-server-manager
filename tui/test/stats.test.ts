import { expect, test } from "bun:test"
import { compactSize, parseStatsLine, shortSize, uptimeShort } from "../src/domain/stats"
import { bigRows } from "../src/ui/BigText"
import { sparkline } from "../src/ui/Sparkline"
import { cardsThatFit } from "../src/screens/ServerCards"
import { clickKey } from "../src/ui/KeyBar"

test("docker stats lines, also behind the screen clear docker sends", () => {
  expect(parseStatsLine("\x1b[2J\x1b[H12.50%\t1.2GiB / 15.6GiB\t7.70%")).toEqual({
    cpu: 12.5, memUsed: "1.2G", memLimit: "15.6G", memPercent: 7.7,
  })
  expect(parseStatsLine("0.00%\t512MiB / 2GiB\t25.00%")?.memUsed).toBe("512M")
  expect(parseStatsLine("")).toBeNull()
  expect(parseStatsLine("--\t-- / --\t--")).toBeNull()
})

test("sizes get short for the cards", () => {
  expect(shortSize("0B")).toBe("0B")
  expect(shortSize(" 980KiB ")).toBe("980K")
  expect(compactSize("2.29G")).toBe("2.3G")
  expect(compactSize("15.6G")).toBe("16G")
  expect(compactSize("512M")).toBe("512M")
})

test("uptime from Docker's status text", () => {
  expect(uptimeShort("Up 2 hours (healthy)")).toBe("2h")
  expect(uptimeShort("Up About an hour")).toBe("1h")
  expect(uptimeShort("Up 12 seconds (health: starting)")).toBe("12s")
  expect(uptimeShort("Up Less than a second")).toBe("0s")
  expect(uptimeShort("Up 3 days")).toBe("3d")
  expect(uptimeShort("Exited (0) 3 hours ago")).toBeNull()
  expect(uptimeShort("")).toBeNull()
})

test("big digits are three rows of half blocks", () => {
  expect(bigRows("1")).toEqual(["▀█ ", " █ ", "▀▀▀"])
  expect(bigRows("10")).toHaveLength(3)
  expect(bigRows("10")[0]).toBe("▀█  █▀█")
  expect(bigRows("?")).toEqual(["  ", "  ", "  "]) // unknown: blank
})

test("sparkline levels follow the values", () => {
  expect(sparkline([0, 50, 100], 100)).toBe("▁▅█")
  expect(sparkline([2, 4])).toBe("▅█") // own maximum
  expect(sparkline([])).toBe("")
})

test("cards that fit next to each other", () => {
  expect(cardsThatFit(83, 4)).toBe(4)
  expect(cardsThatFit(55, 4)).toBe(2)
  expect(cardsThatFit(30, 4)).toBe(0) // one card alone looks lost
  expect(cardsThatFit(200, 4)).toBe(4)
})

test("key chips know which key a click sends", () => {
  expect(clickKey({ key: "enter", label: "" })).toBe("return")
  expect(clickKey({ key: "esc", label: "" })).toBe("escape")
  expect(clickKey({ key: "q", label: "" })).toBe("q")
  expect(clickKey({ key: "y/n", label: "" })).toBeUndefined()
  expect(clickKey({ key: "←→", label: "" })).toBeUndefined()
})
