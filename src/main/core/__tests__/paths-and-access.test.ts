import { describe, it, expect } from "vitest"
import path from "path"
import { createExcludeMatcher, isSizeInRange, isWithinDepth } from "../exclude-patterns"
import { isPathWithin } from "../path-access"
import { isSafeFolderPattern, isMediaFile } from "../ipc-validation"
import { toMediaUrl, fromMediaUrl } from "../../../shared/media-url"
import { DEFAULT_EXCLUDE_PATTERNS } from "../../../shared/constants"

describe("exclude patterns", () => {
  const excluded = createExcludeMatcher(DEFAULT_EXCLUDE_PATTERNS)

  it("does not skip a library that lives under an excluded folder name", () => {
    expect(excluded("D:/Temp/Photos/a.jpg", "D:/Temp/Photos")).toBe(false)
    expect(excluded("D:\\Temp\\Photos\\a.jpg", "D:\\Temp\\Photos")).toBe(false)
  })

  it("still skips matching folders below the root", () => {
    expect(excluded("D:/Photos/temp/a.jpg", "D:/Photos")).toBe(true)
    expect(excluded("D:/Photos/x/node_modules/a.jpg", "D:/Photos")).toBe(true)
    expect(excluded("D:/Photos/notes.tmp", "D:/Photos")).toBe(true)
  })

  it("matches a picked folder by its full path", () => {
    const matcher = createExcludeMatcher(["D:\\Photos\\Private"])
    expect(matcher("D:/Photos/Private/a.jpg", "D:/Photos")).toBe(true)
    expect(matcher("D:/Photos/Privately/a.jpg", "D:/Photos")).toBe(false)
  })

  it("applies size and depth limits, 0 meaning unlimited", () => {
    expect(isSizeInRange(5, { minFileSize: 10, maxFileSize: 0 })).toBe(false)
    expect(isSizeInRange(50, { minFileSize: 0, maxFileSize: 10 })).toBe(false)
    expect(isSizeInRange(50, { minFileSize: 0, maxFileSize: 0 })).toBe(true)
    expect(isWithinDepth(30, { includeSubfolders: true, maxDepth: 0 })).toBe(true)
    expect(isWithinDepth(3, { includeSubfolders: true, maxDepth: 2 })).toBe(false)
    expect(isWithinDepth(1, { includeSubfolders: false, maxDepth: 0 })).toBe(false)
  })
})

describe("renderer path checks", () => {
  const root = path.resolve("/library")

  it("keeps requests inside the chosen folder", () => {
    expect(isPathWithin(path.join(root, "a/b.jpg"), root)).toBe(true)
    expect(isPathWithin(`${root}/../secret.jpg`, root)).toBe(false)
    expect(isPathWithin(`${root}-other/a.jpg`, root)).toBe(false)
    expect(isPathWithin("relative/a.jpg", root)).toBe(false)
  })

  it("only treats media files as openable and rejects climbing patterns", () => {
    expect(isMediaFile("a/b.JPG")).toBe(true)
    expect(isMediaFile("a/setup.exe")).toBe(false)
    expect(isSafeFolderPattern("YYYY/MM/")).toBe(true)
    expect(isSafeFolderPattern("../YYYY")).toBe(false)
  })
})

describe("media URLs", () => {
  it.each([
    "C:/photos/Trip #2/100% sure?.jpg",
    "/Users/Ann/Pictures/a.jpg",
    "//nas/share/a b.jpg",
  ])("round-trips %s", (filePath) => {
    const url = toMediaUrl(filePath, 480)
    expect(new URL(url).host).toBe("local")
    expect(new URL(url).searchParams.get("w")).toBe("480")
    expect(fromMediaUrl(url)).toBe(filePath)
  })
})
