import { shell } from "electron"
import fs from "fs/promises"
import { constants as fsConstants, existsSync, readdirSync } from "fs"
import path from "path"
import trash from "trash"
import { type Result, fail, ok } from "../../shared/types/results"

/**
 * Normalizes slash symbols according to system standards.
 */
export function normalizePath(p: string): string {
  return path.normalize(p)
}

export function isSamePath(a: string, b: string): boolean {
  const resolvedA = path.resolve(a)
  const resolvedB = path.resolve(b)
  return process.platform === "linux"
    ? resolvedA === resolvedB
    : resolvedA.toLowerCase() === resolvedB.toLowerCase()
}

/**
 * Checks if a file or folder exists.
 */
export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

/**
 * Verifies that the destination drive has enough remaining space for the planned copy/move operations.
 */
export async function checkAvailableDiskSpace(
  dirPath: string,
  requiredBytes: number
): Promise<Result<void>> {
  try {
    // Note: Node.js does not have standard cross-platform fs.statfs in older versions,
    // but Node.js 18.9.0+ has fs.statfs. Let's try to use it, fallback gracefully if not supported.
    if (typeof fs.statfs === "function") {
      // The destination folder usually does not exist yet; measure its closest existing parent
      let probe = path.resolve(dirPath)
      while (!existsSync(probe) && path.dirname(probe) !== probe) {
        probe = path.dirname(probe)
      }
      const stats = await fs.statfs(probe)
      const freeSpace = stats.bfree * stats.bsize
      if (freeSpace < requiredBytes) {
        return fail({ code: "DISK_FULL", requiredBytes, path: dirPath })
      }
    }
    return ok(undefined)
  } catch {
    // If statfs fails or doesn't exist, proceed (better to try operation than block arbitrarily)
    return ok(undefined)
  }
}

const TRASH_CHUNK_SIZE = 50

export interface TrashBatchResult {
  successfulPaths: string[]
  failures: { path: string; reason: string }[]
}

export const FOLDER_UNREADABLE =
  "Its folder could not be read, so the file stays in the library"

/**
 * A missing file only counts as removed while its folder can be listed; otherwise the drive may
 * just be away. For a file nothing was done to, an empty folder is not proof either, as that is
 * what an unmounted drive leaves behind.
 */
export function isConfirmedGone(filePath: string, { allowEmptyFolder = false } = {}): boolean {
  const normalized = path.normalize(filePath)
  if (existsSync(normalized)) return false
  try {
    const entries = readdirSync(path.dirname(normalized))
    return allowEmptyFolder || entries.length > 0
  } catch {
    return false
  }
}

function describeTrashError(e: unknown): string {
  const err = e as { code?: string; message?: string }
  if (err.code === "EBUSY") return "File is in use by another program"
  if (err.code === "EACCES" || err.code === "EPERM") return "Permission denied"
  return err.message || "Moving to trash failed"
}

/**
 * Moves files to the OS Recycle Bin/Trash in chunks.
 * Each chunk goes through one native `trash` call (one helper process per chunk),
 * then every path still on disk is retried individually with Electron's shell.trashItem.
 * Success is decided by the file actually leaving disk, so a path that is already gone counts as trashed
 * if its folder is still there.
 */
export async function moveManyToTrash(
  filePaths: string[],
  onChunkDone?: (processedCount: number, lastPath: string) => void
): Promise<TrashBatchResult> {
  const successfulPaths: string[] = []
  const failures: TrashBatchResult["failures"] = []

  for (let i = 0; i < filePaths.length; i += TRASH_CHUNK_SIZE) {
    const chunk = filePaths.slice(i, i + TRASH_CHUNK_SIZE)
    const remaining: string[] = []
    for (const p of chunk) {
      if (existsSync(normalizePath(p))) remaining.push(p)
      else if (isConfirmedGone(p)) successfulPaths.push(p)
      else failures.push({ path: p, reason: FOLDER_UNREADABLE })
    }

    if (remaining.length > 0) {
      try {
        await trash(remaining.map(normalizePath), { glob: false })
      } catch (e: unknown) {
        console.warn("[trash] batch trash failed, retrying per file:", describeTrashError(e))
      }
    }

    for (const p of remaining) {
      const normalized = normalizePath(p)
      if (!existsSync(normalized)) {
        if (isConfirmedGone(p, { allowEmptyFolder: true })) successfulPaths.push(p)
        else failures.push({ path: p, reason: FOLDER_UNREADABLE })
        continue
      }
      try {
        await shell.trashItem(normalized)
        successfulPaths.push(p)
      } catch (e: unknown) {
        const reason = describeTrashError(e)
        console.error("[trash] failed to trash", normalized, reason)
        failures.push({ path: p, reason })
      }
    }

    onChunkDone?.(Math.min(i + TRASH_CHUNK_SIZE, filePaths.length), chunk[chunk.length - 1])
  }

  return { successfulPaths, failures }
}

/**
 * Safely moves a file to a new target path (and creates target directories if they don't exist).
 */
export async function moveFile(
  srcPath: string,
  destPath: string
): Promise<Result<void>> {
  try {
    const src = normalizePath(srcPath)
    const dest = normalizePath(destPath)

    if (!existsSync(src)) {
      return fail({ code: "FILE_NOT_FOUND", path: src })
    }

    if (isSamePath(src, dest)) {
      return ok(undefined)
    }

    // fs.rename silently replaces an existing destination on Windows; never overwrite user files
    if (existsSync(dest)) {
      return fail({ code: "UNKNOWN", message: `Destination already exists: ${dest}` })
    }

    const destDir = path.dirname(dest)
    await fs.mkdir(destDir, { recursive: true })

    // Use fs.rename which is atomic on the same drive.
    // If it fails due to EXDEV (cross-device link), fallback to copy + unlink.
    try {
      await fs.rename(src, dest)
    } catch (renameErr: unknown) {
      const err = renameErr as { code?: string }
      if (err.code === "EXDEV") {
        await fs.copyFile(src, dest, fsConstants.COPYFILE_EXCL)
        await fs.unlink(src)
      } else {
        throw renameErr
      }
    }

    return ok(undefined)
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string }
    if (err.code === "EACCES" || err.code === "EPERM") {
      return fail({ code: "PERMISSION_DENIED", path: srcPath })
    }
    if (err.code === "EBUSY") {
      return fail({ code: "FILE_BUSY", path: srcPath })
    }
    if (err.code === "ENOSPC") {
      return fail({ code: "DISK_FULL", requiredBytes: 0, path: destPath })
    }
    if (err.code === "EEXIST") {
      return fail({ code: "UNKNOWN", message: `Destination already exists: ${destPath}` })
    }
    return fail({ code: "UNKNOWN", message: err.message || "File move failed" })
  }
}

/**
 * Safely copies a file to a new target path.
 */
export async function copyFile(
  srcPath: string,
  destPath: string
): Promise<Result<void>> {
  try {
    const src = normalizePath(srcPath)
    const dest = normalizePath(destPath)

    if (!existsSync(src)) {
      return fail({ code: "FILE_NOT_FOUND", path: src })
    }

    const destDir = path.dirname(dest)
    await fs.mkdir(destDir, { recursive: true })

    await fs.copyFile(src, dest, fsConstants.COPYFILE_EXCL)
    return ok(undefined)
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string }
    if (err.code === "EACCES" || err.code === "EPERM") {
      return fail({ code: "PERMISSION_DENIED", path: srcPath })
    }
    if (err.code === "EBUSY") {
      return fail({ code: "FILE_BUSY", path: srcPath })
    }
    if (err.code === "ENOSPC") {
      return fail({ code: "DISK_FULL", requiredBytes: 0, path: destPath })
    }
    if (err.code === "EEXIST") {
      return fail({ code: "UNKNOWN", message: `Destination already exists: ${destPath}` })
    }
    return fail({ code: "UNKNOWN", message: err.message || "File copy failed" })
  }
}
