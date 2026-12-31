import type { QualityMetrics } from "../../shared/types/media"

interface ScoreParams {
  blurScore: number // 0 - 100 (where 0 is completely blurry, 100 is maximum sharpness)
  brightness: number // 0 - 255 (average pixel brightness)
  peakBrightness?: number // 0 - 255 (95th percentile peak brightness)
  contrast?: number // 0 - 255 (max - min)
  width?: number
  height?: number
  size: number // bytes
  filename: string
  /** Overrides the darkness test when its inputs are not all known */
  dark?: boolean
  thresholds: {
    blurThreshold: number
    darknessThreshold: number
    screenshotDetection: boolean
    minResolution: number
  }
}

/**
 * Checks if a filename is indicative of a screenshot.
 */
export function isScreenshotByName(filename: string): boolean {
  const name = filename.toLowerCase()
  return (
    name.includes("screenshot") ||
    name.includes("screen_shot") ||
    /(?:^|[_\-. ])capture(?:[_\-. ]|$)/i.test(name) ||
    name.startsWith("ss_")
  )
}

export interface FrameMetrics {
  blurScore: number // 0 - 100
  brightness: number // 0 - 255 (average)
  peakBrightness: number // 0 - 255 (95th percentile)
  contrast: number // 0 - 255 (max - min)
}

// Below this a frame is black, blank or mid-fade: nothing in it could look sharp
const MIN_FRAME_CONTRAST = 30

/**
 * Sums up the sampled frames of a video. A single frame can be a fade, a loading screen or a fast
 * pan, so the lower median decides: a video is blurry or dark when at least half of its frames are.
 */
export function summarizeFrames(frames: FrameMetrics[]): FrameMetrics {
  const lowerMedian = (from: FrameMetrics[], key: keyof FrameMetrics) =>
    from.map((frame) => frame[key]).sort((a, b) => a - b)[Math.floor((from.length - 1) / 2)]
  const detailed = frames.filter((frame) => frame.contrast >= MIN_FRAME_CONTRAST)

  return {
    blurScore: lowerMedian(detailed.length > 0 ? detailed : frames, "blurScore"),
    brightness: lowerMedian(frames, "brightness"),
    peakBrightness: lowerMedian(frames, "peakBrightness"),
    contrast: lowerMedian(frames, "contrast"),
  }
}

/**
 * Computes QualityMetrics including checks for blur, dark, screenshot, and size.
 * Aggregates these signals into a final composite quality score (0 - 100).
 */
export function evaluateQuality(params: ScoreParams): QualityMetrics {
  const {
    blurScore,
    brightness,
    peakBrightness,
    contrast,
    width,
    height,
    size,
    filename,
    thresholds,
  } = params

  // A photo is considered dark only if:
  // 1. Its average brightness is below the darknessThreshold.
  // 2. Its peak brightness (95th percentile) is low (below 120) to ensure there are no bright subjects/highlights.
  // 3. Its contrast is low (below 100) to ensure it's not a high-contrast graphic or dark mode scene.
  const isDark = params.dark ?? (
    brightness < thresholds.darknessThreshold &&
    (peakBrightness === undefined || peakBrightness < 120) &&
    (contrast === undefined || contrast < 100))

  const isBlurry = blurScore < thresholds.blurThreshold

  const isScreenshot =
    thresholds.screenshotDetection && isScreenshotByName(filename)

  const resolution = width && height ? width * height : null
  const isSmall =
    (resolution !== null && resolution < thresholds.minResolution) ||
    size < 10240 // less than 10KB is also flagged as small

  // Calculate composite quality score (0 - 100)
  // We start at 100 and penalize based on various defect markers
  let compositeScore = 100

  if (isBlurry && thresholds.blurThreshold > 0) {
    // Blurriness penalty is scaled by how far below the threshold it is
    const severityFactor =
      Math.max(0, (thresholds.blurThreshold - blurScore) / thresholds.blurThreshold)
    const penalty = 20 + Math.round(severityFactor * 35) // 20 - 55 penalty
    compositeScore -= penalty
  }

  if (isDark && thresholds.darknessThreshold > 0) {
    // Darkness penalty: how far below threshold (0 to darknessThreshold)
    const severityFactor =
      Math.max(0, (thresholds.darknessThreshold - brightness) / thresholds.darknessThreshold)
    const penalty = 15 + Math.round(severityFactor * 20) // 15 - 35 penalty
    compositeScore -= penalty
  }

  if (isSmall) {
    compositeScore -= 20
  }

  if (isScreenshot) {
    // Screenshots are usually not "bad quality" but are highly likely to be clutter,
    // so we apply a slight penalty to rank them lower in keep-order.
    compositeScore -= 15
  }

  // Ensure score is bounded between 0 and 100
  compositeScore = Math.max(0, Math.min(100, compositeScore))

  return {
    blurScore,
    brightness,
    peakBrightness,
    contrast,
    isDark,
    isBlurry,
    isScreenshot,
    isSmall,
    compositeScore,
  }
}
