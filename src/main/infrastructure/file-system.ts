import { shell } from "electron"
import fs from "fs/promises"
import { constants as fsConstants, existsSync, statSync } from "fs"
import path from "path"
import trash from "trash"
import { type Result, fail, ok } from "../../shared/types/results"

/**
 * Normalizes slash symbols according to system standards.
 */
export function normalizePath(p: string): string {
  return path.normalize(p)
}

function isSamePath(a: string, b: string): boolean {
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
 * Returns basic file stats (size in bytes, filesystem birthtime and mtime in ISO format).
 */
export function getFileSyncStats(
  filePath: string
): Result<{ size: number; birthtime: string; mtime: string }> {
  try {
    const stats = statSync(filePath)
    return ok({
      size: stats.size,
      birthtime: stats.birthtime.toISOString(),
      mtime: stats.mtime.toISOString(),
    })
  } catch (e: unknown) {
    const err = e as { code?: string; message?: string }
    if (err.code === "ENOENT") {
      return fail({ code: "FILE_NOT_FOUND", path: filePath })
    }
    if (err.code === "EACCES") {
      return fail({ code: "PERMISSION_DENIED", path: filePath })
    }
    return fail({
      code: "UNKNOWN",
      message: err.message || "Stats reading failed",
    })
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
      const stats = await fs.statfs(dirPath)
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
 * Success is decided by the file actually leaving disk, so a path that is already gone counts as trashed.
 */
export async function moveManyToTrash(
  filePaths: string[],
  onChunkDone?: (processedCount: number, lastPath: string) => void
): Promise<TrashBatchResult> {
  const successfulPaths: string[] = []
  const failures: TrashBatchResult["failures"] = []

  for (let i = 0; i < filePaths.length; i += TRASH_CHUNK_SIZE) {
    const chunk = filePaths.slice(i, i + TRASH_CHUNK_SIZE)
    const remaining = chunk.filter((p) => existsSync(normalizePath(p)))

    if (remaining.length > 0) {
      try {
        await trash(remaining.map(normalizePath), { glob: false })
      } catch (e: unknown) {
        console.warn("[trash] batch trash failed, retrying per file:", describeTrashError(e))
      }
    }

    for (const p of chunk) {
      const normalized = normalizePath(p)
      if (!existsSync(normalized)) {
        successfulPaths.push(p)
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
    if (err.code === "EEXIST") {
      return fail({ code: "UNKNOWN", message: `Destination already exists: ${destPath}` })
    }
    return fail({ code: "UNKNOWN", message: err.message || "File copy failed" })
  }
}
