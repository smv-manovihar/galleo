import path from "path"
import { ALL_SUPPORTED_EXTENSIONS } from "../../shared/constants"
import type { AppSettings } from "../../shared/types/settings"
import type { OrganizePreviewItem } from "../../shared/types/ipc"

const MEDIA_EXTENSIONS = new Set<string>([...ALL_SUPPORTED_EXTENSIONS, "heif", "tif", "avif"])

export function isMediaFile(filePath: string): boolean {
  return MEDIA_EXTENSIONS.has(path.extname(filePath).slice(1).toLowerCase())
}

export function isString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && !value.includes("\0")
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString)
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Shape check of the parts of the settings that main acts on. */
export function isSettings(value: unknown): value is AppSettings {
  if (!isObject(value)) return false
  const { folders, scanning, quality, organization, ui, performance } = value
  if (![folders, scanning, quality, organization, ui, performance].every(isObject)) return false
  const f = folders as AppSettings["folders"]
  const s = scanning as AppSettings["scanning"]
  const q = quality as AppSettings["quality"]
  const o = organization as AppSettings["organization"]
  return (
    Array.isArray(f.roots) &&
    f.roots.every((r) => isObject(r) && isString(r.path) && typeof r.enabled === "boolean") &&
    typeof f.destination === "string" &&
    ["recycle-bin", "app-trash", "permanent"].includes(f.trashMode) &&
    (f.appTrashPath === undefined || typeof f.appTrashPath === "string") &&
    isStringArray(s.excludePatterns) &&
    isStringArray(s.supportedExtensions) &&
    [
      s.maxDepth,
      s.minFileSize,
      s.maxFileSize,
      q.blurThreshold,
      q.darknessThreshold,
      q.minResolution,
    ].every((n) => Number.isFinite(n)) &&
    typeof o.folderPattern === "string" &&
    ["rename", "skip", "overwrite"].includes(o.conflictResolution)
  )
}

/** A folder pattern may only create folders below the destination. */
export function isSafeFolderPattern(value: unknown): value is string {
  return isString(value) && !value.split(/[\\/]/).some((part) => part.trim() === "..")
}

export function isOrganizeItems(value: unknown): value is OrganizePreviewItem[] {
  return (
    Array.isArray(value) &&
    value.every(
      (i) => isObject(i) && isString(i.mediaId) && isString(i.sourcePath) && isString(i.targetPath)
    )
  )
}
