import type { OrganizePreviewItem } from "../../shared/types/ipc"
import type { MediaItem } from "../../shared/types/media"
import type { AppSettings } from "../../shared/types/settings"
import { pathKey, toCanonicalPath } from "../../shared/paths"

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/**
 * Builds the folder structure fragment based on a pattern and target date.
 * Supported tokens: {YYYY}/YYYY, {MM}/MM, {MMMM}/MMMM, {DD}/DD, {camera}/camera
 */
export function buildFolderPathFromPattern(
  pattern: string,
  date: Date,
  camera?: string
): string {
  const year = date.getFullYear().toString()
  const monthVal = date.getMonth() + 1
  const MM = monthVal.toString().padStart(2, "0")
  const MMMM = MONTH_NAMES[date.getMonth()]
  const DD = date.getDate().toString().padStart(2, "0")
  const cameraVal = camera ? camera.trim().replace(/[/\\:*?"<>|]/g, "_") : ""

  let result = pattern
    .replace(/\{YYYY\}|YYYY/g, year)
    .replace(/\{MMMM\}|MMMM/g, MMMM)
    .replace(/\{MM\}|MM/g, MM)
    .replace(/\{DD\}|DD/g, DD)
    .replace(/\{camera\}|camera/gi, cameraVal)

  // Normalize path separators (ensure forward slashes for internal consistency)
  result = result.replace(/\\/g, "/").replace(/\/+/g, "/")

  // Strip leading and trailing slashes from fragment
  const clean = result.replace(/^\/+|\/+$/g, "")
  return clean ? `${clean}/` : ""
}

/**
 * Generates a unique target filename if a file with the same name already exists in target path.
 * E.g. "photo.jpg" -> "photo_1.jpg"
 */
export function resolveFilenameConflict(
  originalName: string,
  existingNames: Set<string>
): string {
  if (!existingNames.has(originalName.toLowerCase())) {
    return originalName
  }

  const dotIndex = originalName.lastIndexOf(".")
  const base =
    dotIndex !== -1 ? originalName.substring(0, dotIndex) : originalName
  const ext = dotIndex !== -1 ? originalName.substring(dotIndex) : ""

  let counter = 1
  let newName = `${base}_${counter}${ext}`
  while (existingNames.has(newName.toLowerCase())) {
    counter++
    newName = `${base}_${counter}${ext}`
  }

  return newName
}

/**
 * Computes target destinations for a set of media items during a dry run organization phase.
 * Resolves naming conflicts among planned items and existing files in O(N+M) time.
 * All returned paths use forward slashes.
 */
export function planOrganization(params: {
  items: MediaItem[]
  destinationDir?: string
  pattern: string
  // A set of lowercase file paths that already exist on disk in the destination directory,
  // to avoid overwriting existing files.
  existingFilePaths: Set<string>
  conflictResolution?: AppSettings["organization"]["conflictResolution"]
}): OrganizePreviewItem[] {
  const { items, destinationDir, pattern, existingFilePaths } = params
  const conflictResolution = params.conflictResolution ?? "rename"
  const result: OrganizePreviewItem[] = []

  const prefix = destinationDir
    ? `${toCanonicalPath(destinationDir).replace(/\/+$/, "")}/`
    : ""

  // Pre-index existing files by directory for O(1) filename conflict checks
  const existingFilesByDir = new Map<string, Set<string>>()
  for (const diskPath of existingFilePaths) {
    const norm = pathKey(diskPath)
    const lastSlash = norm.lastIndexOf("/")
    if (lastSlash !== -1) {
      const dir = norm.substring(0, lastSlash + 1)
      const filename = norm.substring(lastSlash + 1)
      let set = existingFilesByDir.get(dir)
      if (!set) {
        set = new Set()
        existingFilesByDir.set(dir, set)
      }
      set.add(filename)
    }
  }

  // Names claimed by this batch, per target directory
  const assignedByDir = new Map<string, Set<string>>()
  // Occupied names per target directory (existing on disk + assigned in this batch)
  const occupiedByDir = new Map<string, Set<string>>()

  const planned = items.flatMap((item) => {
    const date = new Date(item.dateTarget)
    if (isNaN(date.getTime())) return [] // Skip invalid dates

    const folderFragment = buildFolderPathFromPattern(
      pattern,
      date,
      (item as unknown as { camera?: string }).camera
    )
    const dirKey = `${prefix}${folderFragment}`.toLowerCase()
    let assigned = assignedByDir.get(dirKey)
    let occupied = occupiedByDir.get(dirKey)
    if (!assigned || !occupied) {
      assigned = new Set()
      occupied = new Set(existingFilesByDir.get(dirKey))
      assignedByDir.set(dirKey, assigned)
      occupiedByDir.set(dirKey, occupied)
    }
    const nameKey = item.name.toLowerCase()
    const inPlace = prefix !== "" && pathKey(item.path) === `${dirKey}${nameKey}`
    // Files already where they belong claim their name before anything else is planned
    if (inPlace) {
      assigned.add(nameKey)
      occupied.add(nameKey)
    }
    return [{ item, folderFragment, assigned, occupied, inPlace }]
  })

  for (const { item, folderFragment, assigned, occupied, inPlace } of planned) {
    const nameKey = item.name.toLowerCase()
    const takenByBatch = !inPlace && assigned.has(nameKey)
    const conflict = !inPlace && occupied.has(nameKey)

    let filename = item.name
    // Two files of this batch can never share a name, whatever the setting for existing files is
    if (
      conflict &&
      (conflictResolution === "rename" ||
        (conflictResolution === "overwrite" && takenByBatch))
    ) {
      filename = resolveFilenameConflict(item.name, occupied)
    }
    occupied.add(filename.toLowerCase())
    assigned.add(filename.toLowerCase())

    const relativePath = `${folderFragment}${filename}`

    result.push({
      mediaId: item.id,
      sourcePath: item.path,
      targetPath: inPlace ? toCanonicalPath(item.path) : `${prefix}${relativePath}`,
      relativePath,
      conflict,
      conflictReason: conflict
        ? takenByBatch
          ? "duplicate_target"
          : "already_exists"
        : undefined,
      dateTarget: item.dateTarget,
      dateTargetSource: item.dateTargetSource,
      size: item.size,
      mediaType: item.mediaType,
      thumbnailPath: item.thumbnailPath,
    })
  }

  return result
}
