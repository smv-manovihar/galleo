import { describe, it, expect } from "vitest"
import type { MediaItem } from "../../../shared/types/media"
import { parseSearchQuery, matchesSearch, searchUsesReviewState } from "../media-search"

const makeItem = (overrides: Partial<MediaItem> = {}): MediaItem => ({
  id: "id",
  path: "D:\\Photos\\Goa Trip\\IMG_2024_beach.jpg",
  name: "IMG_2024_beach.jpg",
  size: 2_000_000,
  extension: "jpg",
  mediaType: "photo",
  width: 4000,
  height: 3000,
  dateAdded: "2026-01-01T00:00:00.000Z",
  dateFileSystem: "2024-05-17T09:30:00.000Z",
  dateTarget: "2024-05-17T09:30:00.000Z",
  dateTargetSource: "exif",
  isDuplicate: false,
  isBestInDuplicateGroup: false,
  reviewState: "pending",
  ...overrides,
})

const matches = (query: string, item: MediaItem, state: MediaItem["reviewState"] = item.reviewState) =>
  matchesSearch(item, parseSearchQuery(query), state)

describe("media search", () => {
  it("matches every word in any order", () => {
    const item = makeItem()
    expect(matches("beach 2024", item)).toBe(true)
    expect(matches("BEACH img", item)).toBe(true)
    expect(matches("beach sunset", item)).toBe(false)
  })

  it("matches folder names and dates written several ways", () => {
    const item = makeItem()
    expect(matches("goa trip", item)).toBe(true)
    expect(matches("may", item)).toBe(true)
    expect(matches("2024-05", item)).toBe(true)
    expect(matches("2024-05-17", item)).toBe(true)
    expect(matches("june", item)).toBe(false)
  })

  it("matches properties named in the query", () => {
    const blurryVideo = makeItem({
      name: "clip.mp4",
      path: "D:/Videos/clip.mp4",
      extension: "mp4",
      mediaType: "video",
      width: undefined,
      height: undefined,
      quality: { blurScore: 5, brightness: 120, isDark: false, isBlurry: true, isScreenshot: false, isSmall: false, compositeScore: 30 },
    })
    expect(matches("video blurry", blurryVideo)).toBe(true)
    expect(matches("photo", blurryVideo)).toBe(false)
    expect(matches("poor", blurryVideo)).toBe(true)
    expect(matches("landscape 4k", makeItem({ width: 4000, height: 3000 }))).toBe(true)
    expect(matches("portrait", makeItem({ width: 3000, height: 4000 }))).toBe(true)
    expect(matches("duplicate", makeItem({ isDuplicate: true }))).toBe(true)
  })

  it("excludes words prefixed with a dash", () => {
    const sharp = makeItem()
    const blurry = makeItem({
      quality: { blurScore: 5, brightness: 120, isDark: false, isBlurry: true, isScreenshot: false, isSmall: false, compositeScore: 40 },
    })
    expect(matches("beach -blurry", sharp)).toBe(true)
    expect(matches("beach -blurry", blurry)).toBe(false)
  })

  it("uses the session review state for review words", () => {
    const item = makeItem({ reviewState: "pending" })
    expect(matches("kept", item, "keep")).toBe(true)
    expect(matches("trash", item, "delete")).toBe(true)
    expect(matches("pending", item, "keep")).toBe(false)
    expect(searchUsesReviewState("beach kept")).toBe(true)
    expect(searchUsesReviewState("beach 2024")).toBe(false)
  })
})
