import { shell, dialog, BrowserWindow } from "electron"
import fs from "fs/promises"
import path from "path"
import { MediaRepository } from "../repositories/media.repository"
import type { MediaItem } from "../../shared/types/media"
import {
  fileExists,
  moveFile,
  copyFile,
  moveManyToTrash,
  type TrashBatchResult,
  checkAvailableDiskSpace,
  isSamePath,
  isConfirmedGone,
  FOLDER_UNREADABLE,
} from "../infrastructure/file-system"
import { mediaIdForPath } from "../core/media-id"
import { pathKey, toCanonicalPath } from "../../shared/paths"
import { isPathWithin } from "../core/path-access"
import type { AppSettings } from "../../shared/types/settings"
import { type Result, ok, fail } from "../../shared/types/results"
import {
  type OrganizePreviewItem,
  type OrganizeProgressPayload,
  type TrashProgressPayload,
  type TrashResultPayload,
  type TrashStatusPayload,
  IPC_CHANNELS,
} from "../../shared/types/ipc"

export class FileOpsService {
  private mediaRepository = new MediaRepository()
  private isTrashing = false
  private currentTrashProgress: TrashProgressPayload | null = null

  public getTrashStatus(): TrashStatusPayload {
    return {
      isTrashing: this.isTrashing,
      progress: this.currentTrashProgress,
    }
  }

  /**
   * Opens the file in the OS default application.
   */
  public async openFile(filePath: string): Promise<Result<void>> {
    try {
      const exists = await fileExists(filePath)
      if (!exists) {
        return fail({ code: "FILE_NOT_FOUND", path: filePath })
      }
      const errorMsg = await shell.openPath(filePath)
      if (errorMsg && errorMsg.trim().length > 0) {
        return fail({
          code: "UNKNOWN",
          message: errorMsg,
        })
      }
      return ok(undefined)
    } catch (e: unknown) {
      const err = e as Error
      return fail({
        code: "UNKNOWN",
        message: err.message || "Opening file failed",
      })
    }
  }

  /**
   * Highlights the file in the default OS file manager (Explorer).
   */
  public async showFile(filePath: string): Promise<Result<void>> {
    try {
      const exists = await fileExists(filePath)
      if (!exists) {
        return fail({ code: "FILE_NOT_FOUND", path: filePath })
      }
      shell.showItemInFolder(filePath)
      return ok(undefined)
    } catch (e: unknown) {
      const err = e as Error
      return fail({
        code: "UNKNOWN",
        message: err.message || "Highlighting file failed",
      })
    }
  }

  /** Moves files into the folder the user chose as their own trash. */
  private async moveToAppTrash(
    paths: string[],
    folders: AppSettings["folders"],
    onProgress: (processedCount: number, lastPath: string) => void
  ): Promise<TrashBatchResult> {
    const trashDir = folders.appTrashPath
    // Inside a library folder the next scan would index the removed files again
    const problem = !trashDir
      ? "No app trash folder is set"
      : folders.roots.some((r) => isPathWithin(trashDir, r.path))
        ? "The app trash folder cannot be inside a library folder"
        : null
    if (!trashDir || problem) {
      return { successfulPaths: [], failures: paths.map((p) => ({ path: p, reason: problem! })) }
    }

    await fs.mkdir(trashDir, { recursive: true })
    const successfulPaths: string[] = []
    const failures: TrashBatchResult["failures"] = []
    for (const [index, p] of paths.entries()) {
      const source = path.normalize(p)
      if (!(await fileExists(source))) {
        if (isConfirmedGone(source)) successfulPaths.push(p)
        else failures.push({ path: p, reason: FOLDER_UNREADABLE })
      } else {
        const res = await moveFile(source, await this.nextFreePath(trashDir, path.basename(source)))
        if (res.ok) successfulPaths.push(p)
        else {
          const reason = res.error.code === "UNKNOWN" ? res.error.message : res.error.code
          failures.push({ path: p, reason })
        }
      }
      onProgress(index + 1, p)
    }
    return { successfulPaths, failures }
  }

  /** Permanent deletion is confirmed by a native dialog every time, whatever the renderer showed. */
  private async deletePermanently(
    paths: string[],
    window: BrowserWindow | undefined,
    onProgress: (processedCount: number, lastPath: string) => void
  ): Promise<TrashBatchResult> {
    const options = {
      type: "warning" as const,
      buttons: ["Cancel", "Delete permanently"],
      defaultId: 0,
      cancelId: 0,
      message: `Permanently delete ${paths.length} ${paths.length === 1 ? "file" : "files"}?`,
      detail: "This cannot be undone. The files do not go to the trash.",
    }
    const { response } = window
      ? await dialog.showMessageBox(window, options)
      : await dialog.showMessageBox(options)
    if (response !== 1) {
      return { successfulPaths: [], failures: paths.map((p) => ({ path: p, reason: "Cancelled" })) }
    }

    const successfulPaths: string[] = []
    const failures: TrashBatchResult["failures"] = []
    for (const [index, p] of paths.entries()) {
      try {
        const target = path.normalize(p)
        if (await fileExists(target)) {
          await fs.rm(target, { force: true })
          successfulPaths.push(p)
        } else if (isConfirmedGone(target)) {
          successfulPaths.push(p)
        } else {
          failures.push({ path: p, reason: FOLDER_UNREADABLE })
        }
      } catch (e: unknown) {
        failures.push({ path: p, reason: (e as Error).message })
      }
      onProgress(index + 1, p)
    }
    return { successfulPaths, failures }
  }

  /**
   * Trashes a list of media paths safely (moves them to the OS Recycle Bin), unless the settings
   * choose an app trash folder or permanent deletion.
   * Partial failures are not errors: the result lists which paths were trashed and why the rest failed.
   */
  public async trashFiles(
    paths: string[],
    window?: BrowserWindow,
    folders?: AppSettings["folders"]
  ): Promise<Result<TrashResultPayload>> {
    this.isTrashing = true
    this.currentTrashProgress = {
      processedCount: 0,
      totalCount: paths.length,
    }

    try {
      const totalCount = paths.length
      const onProgress = (processedCount: number, lastPath: string) => {
        this.currentTrashProgress = { processedCount, totalCount, currentPath: lastPath }
        if (window && !window.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.MEDIA_TRASH_PROGRESS, this.currentTrashProgress)
        }
      }
      const { successfulPaths, failures } =
        folders?.trashMode === "permanent" && paths.length > 0
          ? await this.deletePermanently(paths, window, onProgress)
          : folders?.trashMode === "app-trash"
            ? await this.moveToAppTrash(paths, folders, onProgress)
            : await moveManyToTrash(paths, onProgress)

      // Sync metadata: remove successfully deleted files from local database
      if (successfulPaths.length > 0) {
        this.mediaRepository.deleteMany(successfulPaths)
      }

      if (window && !window.isDestroyed()) {
        window.webContents.send(IPC_CHANNELS.MEDIA_TRASH_COMPLETE, {
          successCount: successfulPaths.length,
          failedPaths: failures.length > 0 ? failures.map((f) => f.path) : null,
        })
      }

      return ok({ successfulPaths, failures })
    } catch (e: unknown) {
      const err = e as Error
      return fail({
        code: "UNKNOWN",
        message: err.message || "Delete operation crashed",
      })
    } finally {
      this.isTrashing = false
      this.currentTrashProgress = null
    }
  }

  /**
   * Returns true if the given absolute file path is located inside
   * any of the tracked root folders.
   */
  private isUnderRoots(filePath: string, rootPaths: string[]): boolean {
    const normalized = filePath.replace(/\\/g, "/").toLowerCase()
    return rootPaths.some((root) => {
      const normalizedRoot = root
        .replace(/\\/g, "/")
        .toLowerCase()
        .replace(/\/$/, "")
      return normalized.startsWith(normalizedRoot + "/")
    })
  }

  /** Both paths name the same file on disk, so there is nothing to move or copy. */
  private async isSameFile(a: string, b: string): Promise<boolean> {
    if (isSamePath(a, b)) return true
    try {
      const [first, second] = await Promise.all([
        fs.stat(a, { bigint: true }),
        fs.stat(b, { bigint: true }),
      ])
      return first.ino !== 0n && first.ino === second.ino && first.dev === second.dev
    } catch {
      return false
    }
  }

  /** "photo.jpg" -> the first of "photo.jpg", "photo_1.jpg", ... that does not exist in `dir`. */
  private async nextFreePath(dir: string, filename: string): Promise<string> {
    const ext = path.extname(filename)
    const base = filename.slice(0, filename.length - ext.length)
    let candidate = path.join(dir, filename)
    for (let counter = 1; await fileExists(candidate); counter++) {
      candidate = path.join(dir, `${base}_${counter}${ext}`)
    }
    return candidate
  }

  /**
   * Executes the planned date organization (moving or copying files into new date subfolders).
   * Conflicts are decided here, against what is on disk now, not against the preview.
   */
  public async executeOrganization(
    previewItems: OrganizePreviewItem[],
    preserveOriginals: boolean,
    window: BrowserWindow,
    rootPaths: string[],
    conflictResolution: AppSettings["organization"]["conflictResolution"] = "rename"
  ): Promise<Result<void>> {
    try {
      const totalCount = previewItems.length
      let processedCount = 0

      // 1. Calculate total bytes to move/copy for disk space pre-check
      let totalBytes = 0
      for (const item of previewItems) {
        try {
          const stat = await fs.stat(item.sourcePath)
          totalBytes += stat.size
        } catch {
          // ignore
        }
      }

      // Check space on target drive only if copying (preserveOriginals) or moving across different drive volumes
      const isCrossVolume = previewItems.some(
        (item) =>
          path.parse(item.sourcePath).root.toLowerCase() !==
          path.parse(item.targetPath).root.toLowerCase()
      )

      if (previewItems.length > 0 && (preserveOriginals || isCrossVolume)) {
        const destParent = path.dirname(previewItems[0].targetPath)
        const spaceCheck = await checkAvailableDiskSpace(destParent, totalBytes)
        if (spaceCheck.ok === false) {
          return fail(spaceCheck.error)
        }
      }

      // Pre-fetch all involved media items in a single query upfront
      const mediaMap = this.mediaRepository.getByIds(
        previewItems.map((i) => i.mediaId)
      )
      const sourceKeys = new Set(previewItems.map((i) => pathKey(i.sourcePath)))
      const placedKeys = new Set<string>()
      const trashedTargets: string[] = []
      const pathsToDelete: string[] = []
      const itemsToUpsert: MediaItem[] = []
      const movesToApply: Array<{
        oldPath: string
        newPath: string
        newName: string
        newExtension: string
      }> = []

      // 2. Process operations one by one (fault-tolerant loop)
      for (const item of previewItems) {
        processedCount++
        let success = false
        let skipped = false
        let errorMsg = undefined

        try {
          const source = path.normalize(item.sourcePath)
          let target = path.normalize(item.targetPath)

          if (!(await fileExists(source))) {
            errorMsg = "Source file missing"
          } else if (await this.isSameFile(source, target)) {
            success = true
          } else {
            // Check target folder exists or create it
            const destDir = path.dirname(target)
            await fs.mkdir(destDir, { recursive: true })

            if (await fileExists(target)) {
              if (conflictResolution === "skip") {
                skipped = true
                success = true
              } else if (
                conflictResolution === "overwrite" &&
                // Never trash a file this run placed or still has to organize
                !placedKeys.has(pathKey(target)) &&
                !sourceKeys.has(pathKey(target)) &&
                (await fs.stat(target)).isFile()
              ) {
                const { failures } = await moveManyToTrash([target])
                if (failures.length > 0) {
                  errorMsg = `Existing file could not be moved to the trash: ${failures[0].reason}`
                } else {
                  trashedTargets.push(toCanonicalPath(target))
                }
              } else {
                target = await this.nextFreePath(destDir, path.basename(source))
              }
            }

            if (!skipped && !errorMsg) {
              const res = preserveOriginals
                ? await copyFile(source, target)
                : await moveFile(source, target)
              success = res.ok
              if (res.ok === false) {
                errorMsg =
                  res.error.code === "UNKNOWN"
                    ? res.error.message
                    : res.error.code === "DISK_FULL"
                      ? "Disk full"
                      : res.error.code
              }
            }

            // 3. Accumulate SQLite cache updates
            if (success && !skipped) {
              const targetPath = toCanonicalPath(target)
              placedKeys.add(pathKey(targetPath))
              const mediaItem = mediaMap.get(item.mediaId)
              if (preserveOriginals) {
                // Copy mode: if the target is inside a tracked root, add a new DB entry for the copy
                if (mediaItem && this.isUnderRoots(targetPath, rootPaths)) {
                  itemsToUpsert.push({
                    ...mediaItem,
                    id: mediaIdForPath(targetPath),
                    path: targetPath,
                    name: path.basename(target),
                  })
                }
              } else {
                // Move mode: update path in-place to preserve FK embeddings if within tracked roots
                if (this.isUnderRoots(targetPath, rootPaths)) {
                  movesToApply.push({
                    oldPath: item.sourcePath,
                    newPath: targetPath,
                    newName: path.basename(target),
                    newExtension: path.extname(target).replace(/^\./, "").toLowerCase(),
                  })
                } else {
                  pathsToDelete.push(item.sourcePath)
                }
              }
            }
          }
        } catch (err: unknown) {
          const e = err as Error
          success = false
          errorMsg = e.message || "Operation failed"
        }

        // Stream progress event to React
        const progressPayload: OrganizeProgressPayload = {
          processedCount,
          totalCount,
          currentFile: path.basename(item.sourcePath),
          success,
          skipped,
          error: errorMsg,
        }
        window.webContents.send(IPC_CHANNELS.ORGANIZE_PROGRESS, progressPayload)
      }

      // 4. Commit batched database transactions
      // Rows of replaced files go first: the moved or copied file takes over their path
      this.mediaRepository.deleteMany([
        ...trashedTargets,
        ...pathsToDelete,
        ...itemsToUpsert.map((i) => i.path),
      ])
      if (movesToApply.length > 0) {
        this.mediaRepository.updateMovedFiles(movesToApply)
      }
      if (itemsToUpsert.length > 0) {
        this.mediaRepository.upsertMany(itemsToUpsert)
      }

      return ok(undefined)
    } catch (e: unknown) {
      const err = e as Error
      return fail({
        code: "UNKNOWN",
        message: err.message || "Organization execution crashed",
      })
    }
  }
}
