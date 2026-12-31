import { toCanonicalPath } from "../../shared/paths"

function toRegexFragment(pattern: string): string {
  // If it's a simple extension pattern like *.tmp or .tmp
  if (/^\*?\.[a-zA-Z0-9_-]+$/.test(pattern)) {
    const ext = pattern.replace(/^\*/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    return `(?:^|/)[^/]*${ext}(?:/|$)`
  }

  // If it has general wildcards
  if (pattern.includes("*")) {
    const escaped = pattern
      .replace(/[.+?^${}()|[\]\\]/g, "\\$&")
      .replace(/\*\*/g, ".*")
      .replace(/\*/g, "[^/]*")
    return `(?:^|/)${escaped}(?:/|$)`
  }

  // Simple name or relative path segment (e.g. ".thumbnails", "node_modules", "bin")
  return `(?:^|/)${pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/|$)`
}

/**
 * Builds the exclusion test for a scan. Patterns are matched against the path below the scanned
 * root, so a library that lives under e.g. a "Temp" folder is not skipped as a whole.
 * Absolute patterns (picked with "Browse Folder") are matched against the full path.
 */
export function createExcludeMatcher(
  excludePatterns: string[]
): (fullPath: string, rootPath: string) => boolean {
  const relative: string[] = []
  const absolute: string[] = []

  for (const rawPattern of excludePatterns ?? []) {
    if (!rawPattern || typeof rawPattern !== "string") continue
    // Strip redundant leading/trailing glob syntax: **/name/** -> name
    const p = toCanonicalPath(rawPattern)
      .trim()
      .replace(/^\*\*\/+/, "")
      .replace(/\/+\*\*$/, "")
      .replace(/\/+\*$/, "")
      .replace(/\/+$/, "")
    if (!p) continue
    if (/^([a-zA-Z]:\/|\/)/.test(p)) absolute.push(toRegexFragment(p))
    else relative.push(toRegexFragment(p))
  }

  const relativeRegex = relative.length ? new RegExp(relative.join("|"), "i") : null
  const absoluteRegex = absolute.length ? new RegExp(absolute.join("|"), "i") : null

  return (fullPath, rootPath) => {
    const full = toCanonicalPath(fullPath)
    if (absoluteRegex?.test(full)) return true
    if (!relativeRegex) return false
    const root = toCanonicalPath(rootPath).replace(/\/+$/, "")
    const inRoot = full.toLowerCase().startsWith(`${root.toLowerCase()}/`)
    return relativeRegex.test(inRoot ? full.slice(root.length + 1) : full)
  }
}

/** minFileSize / maxFileSize are in bytes; a maximum of 0 means unlimited. */
export function isSizeInRange(
  size: number,
  limits: { minFileSize: number; maxFileSize: number }
): boolean {
  return (
    size >= (limits.minFileSize || 0) &&
    (!limits.maxFileSize || size <= limits.maxFileSize)
  )
}

/** `depth` counts folders below the scanned root; a maxDepth of 0 means unlimited. */
export function isWithinDepth(
  depth: number,
  limits: { includeSubfolders: boolean; maxDepth: number }
): boolean {
  if (depth === 0) return true
  return limits.includeSubfolders && (!limits.maxDepth || depth <= limits.maxDepth)
}
