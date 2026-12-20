import path from "path"
import { describe, it, expect, vi } from "vitest"
import { decodeHeifFile, isHeifPath } from "../heif-decoder"
import { analyzeImage, openImage } from "../image-processor"

// The worker needs the built heif-worker.js; decoding on the test thread exercises the same libheif code.
vi.mock("../heif-decoder", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../heif-decoder")>()
  return { ...actual, decodeHeif: actual.decodeHeifFile }
})

vi.mock("../database", () => ({ initDatabase: vi.fn() }))

vi.mock("../app-paths", () => ({
  getThumbnailCacheDir: () => "/mock/cache/thumbnails",
  getVideoFrameCacheDir: () => "/mock/cache/thumbnails/video_frames",
}))

// 64x48 HEVC-coded HEIC: left half red, right half blue
const FIXTURE = path.join(__dirname, "fixtures", "sample.heic")

describe("isHeifPath", () => {
  it("matches .heic and .heif in any case", () => {
    expect(isHeifPath("C:/photos/IMG_0001.HEIC")).toBe(true)
    expect(isHeifPath("/photos/img.heif")).toBe(true)
    expect(isHeifPath("/photos/img.jpg")).toBe(false)
    expect(isHeifPath("/photos/heic.png")).toBe(false)
  })
})

describe("decodeHeifFile", () => {
  it("decodes an HEVC HEIC to RGBA pixels", async () => {
    const { width, height, data } = await decodeHeifFile(FIXTURE)
    expect(width).toBe(64)
    expect(height).toBe(48)
    expect(data.byteLength).toBe(64 * 48 * 4)

    const pixelAt = (x: number, y: number) => {
      const i = (y * width + x) * 4
      return [data[i], data[i + 1], data[i + 2]]
    }
    const [lr, , lb] = pixelAt(8, 24)
    const [rr, , rb] = pixelAt(56, 24)
    expect(lr).toBeGreaterThan(lb)
    expect(rb).toBeGreaterThan(rr)
  })
})

describe("openImage", () => {
  it("hands sharp decoded pixels for HEIC files", async () => {
    const meta = await (await openImage(FIXTURE)).metadata()
    expect(meta.format).toBe("raw")
    expect(meta.width).toBe(64)
    expect(meta.height).toBe(48)
  })
})

describe("analyzeImage", () => {
  it("analyzes a HEIC photo and produces a perceptual hash", async () => {
    const result = await analyzeImage(FIXTURE)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.data.hash).toMatch(/^[0-9a-f]{64}$/)
  })
})
