import { describe, it, expect } from "vitest"
import { createLimiter } from "../concurrency"

describe("createLimiter", () => {
  it("never runs more than max tasks at once and runs them all", async () => {
    const run = createLimiter(2)
    let active = 0
    let peak = 0
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        run(async () => {
          active++
          peak = Math.max(peak, active)
          await new Promise((r) => setTimeout(r, 1))
          active--
          return i
        })
      )
    )
    expect(peak).toBe(2)
    expect(results).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it("releases the slot when a task throws", async () => {
    const run = createLimiter(1)
    await expect(run(async () => { throw new Error("boom") })).rejects.toThrow("boom")
    await expect(run(async () => "ok")).resolves.toBe("ok")
  })
})
