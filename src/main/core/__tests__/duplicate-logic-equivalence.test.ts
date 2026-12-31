import { describe, it, expect } from "vitest"
import { findDuplicates } from "../duplicate-logic"
import { findDuplicates as legacyFindDuplicates } from "./fixtures/legacy-find-duplicates"
import { generateItems } from "./fixtures/generate-media"

describe("findDuplicates matches the released grouping", () => {
  // 8 and 40 are the radius limits offered in the app; 0 and 70 cover the segment index switching off
  for (const radius of [0, 8, 18, 40, 70]) {
    for (const seed of [1, 2, 3]) {
      it(`radius ${radius}, seed ${seed}`, async () => {
        const items = generateItems(1200, seed, radius)
        const [expected, actual] = await Promise.all([
          legacyFindDuplicates(items, radius),
          findDuplicates(items, radius),
        ])
        expect(expected.length).toBeGreaterThan(0)
        expect(actual).toEqual(expected)
      })
    }
  }
})
