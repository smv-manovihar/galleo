import sharp, { type Sharp, type SharpOptions } from "sharp"
import fs from "fs/promises"
import path from "path"
import { type Result, fail, ok } from "../../shared/types/results"
import { bmvbhash } from "blockhash-core"
import { getThumbnailCacheDir, getVideoFrameCacheDir } from "./app-paths"
import { initDatabase } from "./database"
import { decodeHeif, isHeifPath } from "./heif-decoder"

export { getThumbnailCacheDir } from "./app-paths"

import {
  IMAGE_THUMB_SUFFIX,
  VIDEO_THUMB_SUFFIX,
} from "../../shared/constants"

// Every file is decoded once per scan, so libvips' operation cache only costs RAM.
// Its open file handles also lock files on Windows, which blocks trashing and moving them.
sharp.cache(false)
// File-level parallelism comes from the scanner pool; keep per-image libvips threads low to bound peak memory.
sharp.concurrency(2)

let thumbnailCacheDir: string | null = null

/**
 * Opens a photo for a sharp pipeline. HEIC/HEIF is decoded to RGBA off-thread (libvips can't decode HEVC);
 * if that fails, sharp gets the file and reports its own error.
 */
export async function openImage(imagePath: string, options?: SharpOptions): Promise<Sharp> {
  if (isHeifPath(imagePath)) {
    try {
      const { width, height, data } = await decodeHeif(imagePath)
      return sharp(data, { raw: { width, height, channels: 4 } })
    } catch {
      // fall through to sharp
    }
  }
  return sharp(imagePath, options)
}

/**
 * Thumbnails are always generated into the thumbnail cache directory, but rows store absolute
 * paths. Re-anchor a stored path to the current cache directory by filename so a moved data
 * directory (project move, GALLEO_USER_DATA, profile migration) doesn't orphan every thumbnail.
 */
export function resolveThumbnailPath(
  storedPath: string | null | undefined
): string | undefined {
  if (!storedPath) return undefined
  const filename = storedPath.split(/[\\/]/).pop()
  if (!filename) return undefined
  thumbnailCacheDir ??= getThumbnailCacheDir()
  return path.join(thumbnailCacheDir, filename)
}

export interface ImageAnalysisResult {
  blurScore: number // 0 - 100
  brightness: number // 0 - 255 (average)
  peakBrightness: number // 0 - 255 (95th percentile)
  contrast: number // 0 - 255 (max - min)
  hash: string // perceptual hash (hex)
}

/**
 * Purges old/stale version thumbnails for a given mediaId to prevent disk bloat.
 */
export async function purgeOldThumbnailVersions(
  cacheDir: string,
  mediaId: string,
  currentFilename: string
): Promise<void> {
  try {
    const files = await fs.readdir(cacheDir)
    for (const file of files) {
      if (
        (file.startsWith(`${mediaId}_`) || file === `${mediaId}.webp`) &&
        file.endsWith(".webp") &&
        file !== currentFilename &&
        !file.includes("_frame_")
      ) {
        try {
          await fs.unlink(path.join(cacheDir, file))
        } catch {
          // ignore unlink error
        }
      }
    }
  } catch {
    // ignore readdir error
  }
}

/**
 * Purges all cached thumbnail and frame files associated with a specific media ID.
 */
export async function purgeMediaThumbnailFiles(
  mediaId: string,
  thumbnailPath?: string | null
): Promise<void> {
  if (!mediaId) return

  // 1. Unlink specific thumbnailPath if provided and exists
  if (thumbnailPath) {
    try {
      await fs.unlink(thumbnailPath)
    } catch {
      // ignore unlink error
    }
  }

  // 2. Unlink all matching thumbnail files in the main thumbnail directory
  try {
    const cacheDir = getThumbnailCacheDir()
    const files = await fs.readdir(cacheDir)
    for (const file of files) {
      if (
        (file.startsWith(`${mediaId}_`) || file === `${mediaId}.webp` || file.startsWith(`${mediaId}.`)) &&
        (file.endsWith(".webp") || file.endsWith(".jpg") || file.endsWith(".png"))
      ) {
        try {
          await fs.unlink(path.join(cacheDir, file))
        } catch {
          // ignore unlink error
        }
      }
    }
  } catch {
    // ignore readdir error
  }

  // 3. Unlink all video scrubber frame files in the video_frames directory
  try {
    const frameDir = getVideoFrameCacheDir()
    const frameFiles = await fs.readdir(frameDir)
    for (const file of frameFiles) {
      if (file.startsWith(`${mediaId}_frame_`)) {
        try {
          await fs.unlink(path.join(frameDir, file))
        } catch {
          // ignore unlink error
        }
      }
    }
  } catch {
    // ignore readdir error
  }
}

/**
 * Sweeps the thumbnail cache and video frame directories, deleting all orphaned cache
 * files whose mediaId does not exist in the media_items database table.
 */
export async function purgeOrphanedCacheFiles(): Promise<{ freedThumbnails: number; freedFrames: number }> {
  let freedThumbnails = 0
  let freedFrames = 0

  try {
    const db = initDatabase()
    const rows = db.prepare("SELECT id FROM media_items").all() as Array<{ id: string }>
    const activeMediaIds = new Set<string>(rows.map((r) => r.id))

    const cacheDir = getThumbnailCacheDir()
    const frameDir = getVideoFrameCacheDir()

    // 1. Clean orphaned poster and preview thumbnails
    try {
      const entries = await fs.readdir(cacheDir, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isDirectory()) continue

        const filename = entry.name
        if (!filename.endsWith(".webp") && !filename.endsWith(".jpg") && !filename.endsWith(".png")) {
          continue
        }

        const baseName = filename.replace(/\.(webp|jpg|jpeg|png)$/i, "")
        const mediaId = baseName
          .replace(/_poster(?:_v\d+)?$/, "")
          .replace(/_v\d+$/, "")
          .replace(/_frame_\d+$/, "")

        if (mediaId && !activeMediaIds.has(mediaId)) {
          try {
            await fs.unlink(path.join(cacheDir, filename))
            freedThumbnails++
          } catch {
            // ignore unlink error
          }
        }
      }
    } catch {
      // ignore readdir error
    }

    // 2. Clean orphaned video scrubber frames
    try {
      const frameEntries = await fs.readdir(frameDir, { withFileTypes: true })
      for (const entry of frameEntries) {
        if (entry.isDirectory()) continue

        const filename = entry.name
        if (!filename.endsWith(".jpg") && !filename.endsWith(".webp") && !filename.endsWith(".png")) {
          continue
        }

        const match = filename.match(/^(.+)_frame_\d+/)
        const mediaId = match ? match[1] : filename.replace(/\.(jpg|jpeg|webp|png)$/i, "")

        if (mediaId && !activeMediaIds.has(mediaId)) {
          try {
            await fs.unlink(path.join(frameDir, filename))
            freedFrames++
          } catch {
            // ignore unlink error
          }
        }
      }
    } catch {
      // ignore readdir error
    }
  } catch {
    // ignore general errors
  }

  return { freedThumbnails, freedFrames }
}

/**
 * Purges stale photo thumbnails from cacheDir to reclaim disk space.
 */
export async function purgeStalePhotoThumbnails(cacheDir: string): Promise<number> {
  let freedCount = 0
  try {
    const files = await fs.readdir(cacheDir)
    for (const file of files) {
      if (file.endsWith(IMAGE_THUMB_SUFFIX) || file.endsWith("_v1.webp") || file.endsWith("_v2.webp")) {
        if (!file.includes("_frame_") && !file.endsWith(VIDEO_THUMB_SUFFIX)) {
          try {
            await fs.unlink(path.join(cacheDir, file))
            freedCount++
          } catch {
            // ignore unlink error
          }
        }
      }
    }
  } catch {
    // ignore readdir error
  }
  return freedCount
}

/**
 * Checks whether a cached thumbnail matches the current canonical format for its media type.
 * Photos do not use disk thumbnails (returns true to preserve incremental cache hits).
 */
export function isThumbnailCurrent(
  thumbnailPath: string | null | undefined,
  mediaType: "photo" | "video"
): boolean {
  if (mediaType === "photo") return true
  if (!thumbnailPath) return false
  return thumbnailPath.endsWith(VIDEO_THUMB_SUFFIX)
}

/**
 * Generates a thumbnail for the image using sharp and returns the cached path.
 * Note: Disk photo thumbnails are disabled by default to prevent storage bloat.
 */
export async function generateImageThumbnail(
  imagePath: string,
  mediaId: string
): Promise<Result<string>> {
  try {
    const cacheDir = getThumbnailCacheDir()
    const filename = `${mediaId}${IMAGE_THUMB_SUFFIX}`
    const thumbnailPath = path.join(cacheDir, filename)

    // Check if thumbnail is already cached
    try {
      await fs.access(thumbnailPath)
      return ok(thumbnailPath)
    } catch {
      // ignore
    }

    // Invalidate/purge any previous thumbnail versions for this mediaId
    await purgeOldThumbnailVersions(cacheDir, mediaId, filename)

    // Resize image to 800x800 (high quality retina preview), keep aspect ratio, output as compressed webp
    await sharp(imagePath)
      .rotate()
      .resize({
        width: 800,
        height: 800,
        fit: "inside",
        withoutEnlargement: true,
      })
      .webp({ quality: 80 })
      .toFile(thumbnailPath)

    return ok(thumbnailPath)
  } catch (e: unknown) {
    const err = e as Error
    return fail({
      code: "THUMBNAIL_FAILED",
      path: imagePath,
      reason: err.message || "Sharp thumbnail generation failed",
    })
  }
}

interface BrightnessMetrics {
  brightness: number
  peakBrightness: number
  contrast: number
}

/**
 * Computes brightness metrics (average, 95th percentile peak, and contrast).
 * Resizes to 32x32 to get localized luminance grid.
 */
async function computeBrightnessMetrics(
  image: Sharp
): Promise<BrightnessMetrics> {
  try {
    const size = 32
    const { data, info } = await image
      .clone()
      .resize(size, size, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true })

    let sum = 0
    const luminances: number[] = []
    const channels = info.channels || 3

    for (let i = 0; i < data.length; i += channels) {
      const r = data[i]
      const g = data[i + 1]
      const b = data[i + 2]
      const luma = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
      sum += luma
      luminances.push(luma)
    }

    const n = luminances.length
    if (n === 0) {
      return { brightness: 128, peakBrightness: 128, contrast: 0 }
    }
    const average = Math.round(sum / n)

    luminances.sort((a, b) => a - b)
    const minBrightness = luminances[0]
    const maxBrightness = luminances[n - 1]
    const contrast = maxBrightness - minBrightness

    const idx95 = Math.min(n - 1, Math.floor(n * 0.95))
    const peakBrightness = luminances[idx95]

    return {
      brightness: average,
      peakBrightness,
      contrast,
    }
  } catch {
    return {
      brightness: 128,
      peakBrightness: 128,
      contrast: 128,
    }
  }
}

/**
 * Computes a sharpness / blur score using the variance of Laplacian method.
 * Uses local patch-based grid variance on an 800x800 downsampled image.
 * Returns a score from 0 (very blurry) to 100 (very sharp).
 */
async function computeBlurScore(image: Sharp): Promise<number> {
  try {
    const size = 256
    const convolved = await image
      .clone()
      .resize(size, size, { fit: "cover" })
      .greyscale()
      // Convolve with standard Laplacian kernel
      .convolve({
        width: 3,
        height: 3,
        kernel: [0, 1, 0, 1, -4, 1, 0, 1, 0],
      })
      .raw()
      .toBuffer()

    // Divide 256x256 image into a 4x4 grid (16 patches, each 64x64 pixels)
    const patchSize = 64
    const pixelsPerPatch = patchSize * patchSize

    const patchSums = new Float64Array(16)
    const patchSumSquares = new Float64Array(16)
    let globalSum = 0

    for (let y = 0; y < size; y++) {
      const patchY = Math.floor(y / patchSize)
      const yOffset = y * size
      for (let x = 0; x < size; x++) {
        const patchX = Math.floor(x / patchSize)
        const val = convolved[yOffset + x]

        const patchIdx = (patchY << 2) + patchX
        patchSums[patchIdx] += val
        patchSumSquares[patchIdx] += val * val

        globalSum += val
      }
    }

    // Compute global mean and max deviation from mean to detect sharpest edge strength
    const globalMean = globalSum / convolved.length
    let globalMaxDev = 0
    for (let i = 0; i < convolved.length; i++) {
      const dev = Math.abs(convolved[i] - globalMean)
      if (dev > globalMaxDev) {
        globalMaxDev = dev
      }
    }

    // Find the maximum variance among all 16 patches
    let maxPatchVariance = 0
    for (let p = 0; p < 16; p++) {
      const mean = patchSums[p] / pixelsPerPatch
      const variance = patchSumSquares[p] / pixelsPerPatch - mean * mean
      if (variance > maxPatchVariance) {
        maxPatchVariance = variance
      }
    }

    // Normalize variance to 0-100 scale using logarithmic scaling.
    let blurScore = Math.min(
      100,
      Math.max(0, Math.round(Math.log10(maxPatchVariance + 1) * 25))
    )

    // Boost blur score if there are high-contrast sharp edges anywhere (maxDev > 60)
    if (globalMaxDev > 60 && blurScore < 50) {
      const boost = Math.round((globalMaxDev - 60) * 0.75)
      blurScore = Math.min(65, blurScore + boost)
    }

    return blurScore
  } catch {
    return 80 // default to ok quality on failure
  }
}

/**
 * Generates a 16x16 (256-bit) perceptual hash using blockhash-core.
 * Takes the full-resolution source (decoded straight from the file with shrink-on-load): stored hashes
 * must stay bit-identical across versions, and deriving them from an intermediate downscale shifts them
 * by up to ~24 bits.
 */
async function computePerceptualHash(source: Sharp): Promise<string> {
  try {
    // blockhash-core expects raw RGBA data (4 channels)
    const size = 16
    const { data, info } = await source
      .rotate()
      .resize(size, size, { fit: "fill", fastShrinkOnLoad: true })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })

    const hashData = bmvbhash(
      {
        width: info.width,
        height: info.height,
        data: new Uint8Array(data),
      },
      16
    )

    return hashData // Returns hexadecimal string
  } catch {
    return ""
  }
}

// Shortest edge of the in-memory analysis source: exactly what the 256px blur crop needs,
// which lets JPEG shrink-on-load decode at 1/8 scale just like the per-metric pipelines did.
const ANALYSIS_SOURCE_SIZE = 256

/**
 * Performs fast complete analysis pipeline on a photo item in memory (zero disk writes).
 * Blur and brightness share one small decoded buffer; the perceptual hash decodes afterwards,
 * so at most one full-resolution decode per photo is in memory at a time.
 */
export async function analyzeImage(
  imagePath: string
): Promise<Result<ImageAnalysisResult>> {
  try {
    const source = await openImage(imagePath, {
      failOn: "none",
      sequentialRead: true,
    })
    const { data, info } = await source
      .clone()
      .rotate()
      .resize(ANALYSIS_SOURCE_SIZE, ANALYSIS_SOURCE_SIZE, {
        fit: "outside",
        withoutEnlargement: true,
      })
      .toColourspace("srgb")
      .raw()
      .toBuffer({ resolveWithObject: true })

    const img = sharp(data, {
      raw: { width: info.width, height: info.height, channels: info.channels },
    })

    const [brightnessMetrics, blurScore] = await Promise.all([
      computeBrightnessMetrics(img),
      computeBlurScore(img),
    ])
    const hash = await computePerceptualHash(source)

    return ok({
      blurScore,
      brightness: brightnessMetrics.brightness,
      peakBrightness: brightnessMetrics.peakBrightness,
      contrast: brightnessMetrics.contrast,
      hash,
    })
  } catch (e: unknown) {
    const err = e as Error
    return fail({
      code: "UNKNOWN",
      message: err.message || "Image analysis failed",
    })
  }
}
