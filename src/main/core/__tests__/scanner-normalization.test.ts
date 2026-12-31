import { describe, it, expect } from "vitest"
import { createExcludeMatcher } from "../exclude-patterns"
import { mediaIdForPath } from "../media-id"
import { pathKey } from "../../../shared/paths"

const excludedBy = (patterns: string[], filePath: string) =>
  createExcludeMatcher(patterns)(filePath, "d:/photos")

describe("Scanner Path Normalization & Matching", () => {
  it("gives one key and id to the slash and case variants of a path", () => {
    expect(pathKey("D:\\Photos\\SubFolder\\Image.JPG")).toBe("d:/photos/subfolder/image.jpg")
    expect(mediaIdForPath("D:\\Photos\\a.jpg")).toBe(mediaIdForPath("d:/photos/a.jpg"))
  })

  it("matches .thumbnails folders and their contents, also written as a glob", () => {
    for (const pattern of [".thumbnails", "**/.thumbnails/**"]) {
      expect(excludedBy([pattern], "d:/photos/.thumbnails")).toBe(true)
      expect(excludedBy([pattern], "d:/photos/subfolder/.thumbnails/thumb1.jpg")).toBe(true)
    }
  })

  it("prevents false positives on similar folder names", () => {
    const patterns = ["bin", "out", "temp"]
    expect(excludedBy(patterns, "d:/photos/cabin_trip/image.jpg")).toBe(false)
    expect(excludedBy(patterns, "d:/photos/outdoors/sunset.jpg")).toBe(false)
    expect(excludedBy(patterns, "d:/photos/temperature/reading.jpg")).toBe(false)
    expect(excludedBy(patterns, "d:/photos/bin/file.jpg")).toBe(true)
  })

  it("matches wildcard extension patterns", () => {
    expect(excludedBy(["*.tmp", "*.log"], "d:/photos/sub/error.log")).toBe(true)
    expect(excludedBy(["*.tmp", "*.log"], "d:/photos/photo.jpg")).toBe(false)
  })
})
