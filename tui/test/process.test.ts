import { expect, test } from "bun:test"
import { bunRunner, readLines } from "../src/domain/process"

function streamOf(...chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      chunks.forEach((c) => controller.enqueue(enc.encode(c)))
      controller.close()
    },
  })
}

test("lines split across chunks arrive whole", async () => {
  const lines: string[] = []
  const text = await readLines(streamOf("one\ntw", "o\r\nthr", "ee"), (l) => lines.push(l))
  expect(lines).toEqual(["one", "two", "three"])
  expect(text).toBe("one\ntwo\r\nthree")
})

test("a long running stream keeps nothing besides the open line", async () => {
  const lines: string[] = []
  const text = await readLines(streamOf("a\nb", "\nc"), (l) => lines.push(l), false)
  expect(lines).toEqual(["a", "b", "c"])
  expect(text).toBe("")
})

test("run collects output, exit code and cwd", async () => {
  const lines: string[] = []
  const res = await bunRunner.run(["sh", "-c", "pwd; echo err >&2; exit 3"], { cwd: "/", onLine: (l) => lines.push(l) })
  expect(res).toEqual({ code: 3, stdout: "/\n", stderr: "err\n" })
  expect(lines.sort()).toEqual(["/", "err"])
})

test("a missing program is a failed run, not an exception", async () => {
  const res = await bunRunner.run(["/nonexistent/program"])
  expect(res.code).toBe(127)
})

test("stream reports lines and can be stopped", async () => {
  const lines: string[] = []
  const handle = bunRunner.stream(["sh", "-c", "echo a; echo b; sleep 30"], (l) => lines.push(l))
  for (let i = 0; i < 100 && lines.length < 2; i++) await Bun.sleep(10)
  handle.stop()
  await handle.done
  expect(lines).toEqual(["a", "b"])
})
