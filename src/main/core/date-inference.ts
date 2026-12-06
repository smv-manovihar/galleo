import { extractDateFromFilename } from "./filename-parser"

export interface DateResolution {
  targetDate: string // ISO String
  source: "exif" | "filename" | "filesystem"
}

/**
 * Normalizes EXIF string date representations into standard ISO strings.
 * EXIF dates are typically formatted as: "YYYY:MM:DD HH:MM:SS"
 */
export function parseExifDate(
  exifDateStr: string | undefined | null
): Date | null {
  if (!exifDateStr) return null

  const cleaned = exifDateStr.trim()

  // 1. Check EXIF colon format: YYYY:MM:DD (with optional time / subseconds / timezone)
  const exifRegex =
    /^(\d{4}):(\d{2}):(\d{2})(?:[\sT](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:(Z)|([+-]\d{2}:?\d{2}))?)?$/
  const match = cleaned.match(exifRegex)

  if (match) {
    const [, year, month, day, hour = "0", minute = "0", second = "0", , zTz, offsetTz] = match
    const tz = zTz || offsetTz
    const y = parseInt(year, 10)
    const m = parseInt(month, 10) - 1
    const d = parseInt(day, 10)
    const h = parseInt(hour, 10)
    const min = parseInt(minute, 10)
    const s = parseInt(second, 10)

    if (
      y >= 1970 &&
      y <= 2099 &&
      m >= 0 &&
      m <= 11 &&
      d >= 1 &&
      d <= 31 &&
      h >= 0 &&
      h <= 23 &&
      min >= 0 &&
      min <= 59 &&
      s >= 0 &&
      s <= 59
    ) {
      if (tz) {
        const isoMonth = (m + 1).toString().padStart(2, "0")
        const isoDay = d.toString().padStart(2, "0")
        const isoHour = h.toString().padStart(2, "0")
        const isoMin = min.toString().padStart(2, "0")
        const isoSec = s.toString().padStart(2, "0")
        let formattedTz = tz === "Z" ? "Z" : tz
        if (formattedTz !== "Z" && !formattedTz.includes(":")) {
          formattedTz = `${formattedTz.slice(0, 3)}:${formattedTz.slice(3)}`
        }
        const isoStr = `${y}-${isoMonth}-${isoDay}T${isoHour}:${isoMin}:${isoSec}${formattedTz}`
        const parsed = new Date(isoStr)
        if (!isNaN(parsed.getTime())) {
          return parsed
        }
      }

      const date = new Date(y, m, d, h, min, s)
      if (
        date.getFullYear() === y &&
        date.getMonth() === m &&
        date.getDate() === d
      ) {
        return date
      }
    }
    return null
  }

  // 2. Try standard Date constructor, but validate year is within a reasonable range and not NaN
  const standardDate = new Date(cleaned)
  if (!isNaN(standardDate.getTime())) {
    const y = standardDate.getFullYear()
    // Prevent parsing generic numbers/junk as valid standard dates
    if (y >= 1970 && y <= 2099) {
      return standardDate
    }
  }

  return null
}

/**
 * Resolves the final target date using a fallback chain: EXIF -> Inferred Filename -> Filesystem.
 */
export function resolveTargetDate(params: {
  exifDateOriginal?: string | null
  filename: string
  fsBirthTime?: string | null
  fsMTime?: string | null
}): DateResolution {
  // 1. Exif date original (camera capture timestamp) — highest priority
  if (params.exifDateOriginal) {
    const parsed = parseExifDate(params.exifDateOriginal)
    if (parsed) {
      return {
        targetDate: parsed.toISOString(),
        source: "exif",
      }
    }
  }

  // 2. Filename inferred date
  if (params.filename) {
    const parsed = extractDateFromFilename(params.filename)
    if (parsed) {
      return {
        targetDate: parsed.toISOString(),
        source: "filename",
      }
    }
  }

  // 3. Fallback to filesystem birth time (creation), unless mtime is earlier:
  //    copying a file resets birthtime to the copy time but preserves mtime.
  if (params.fsBirthTime) {
    const birthDate = new Date(params.fsBirthTime)
    if (!isNaN(birthDate.getTime())) {
      // Validate it's a reasonable date (e.g. not Jan 1 1970 epoch)
      if (birthDate.getFullYear() > 1980) {
        const mDate = params.fsMTime ? new Date(params.fsMTime) : null
        const earliest =
          mDate && mDate.getFullYear() > 1980 && mDate < birthDate
            ? mDate
            : birthDate
        return {
          targetDate: earliest.toISOString(),
          source: "filesystem",
        }
      }
    }
  }

  // 4. Fallback to filesystem modified time (mtime)
  if (params.fsMTime) {
    const mDate = new Date(params.fsMTime)
    if (!isNaN(mDate.getTime())) {
      if (mDate.getFullYear() > 1980) {
        return {
          targetDate: mDate.toISOString(),
          source: "filesystem",
        }
      }
    }
  }

  // 5. Hard fallback to now
  return {
    targetDate: new Date().toISOString(),
    source: "filesystem",
  }
}
