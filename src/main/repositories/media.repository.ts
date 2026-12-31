import type { Database } from "better-sqlite3"
import type {
  MediaItem,
  MediaType,
  QualityMetrics,
} from "../../shared/types/media"
import type { LibraryFolderItem } from "../../shared/types/ipc"
import type { AppSettings } from "../../shared/types/settings"
import { initDatabase } from "../infrastructure/database"
import {
  purgeMediaThumbnailFiles,
  resolveThumbnailPath,
} from "../infrastructure/image-processor"
import { rekeyMedia } from "../infrastructure/path-migration"
import { mediaIdForPath } from "../core/media-id"
import { toCanonicalPath } from "../../shared/paths"
import { evaluateQuality } from "../core/quality-scoring"

export class MediaRepository {
  private getDb(): Database {
    return initDatabase()
  }

  /**
   * Helper to map a database row to a MediaItem model object
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private rowToMediaItem(row: any): MediaItem {
    let quality: QualityMetrics | undefined = undefined

    if (row.blur_score !== null) {
      quality = {
        blurScore: row.blur_score,
        brightness: row.brightness,
        peakBrightness: row.peak_brightness ?? undefined,
        contrast: row.contrast ?? undefined,
        isDark: Boolean(row.is_dark),
        isBlurry: Boolean(row.is_blurry),
        isScreenshot: Boolean(row.is_screenshot),
        isSmall: Boolean(row.is_small),
        compositeScore: row.composite_score,
      }
    }

    return {
      id: row.id,
      path: row.path,
      name: row.name,
      size: row.size,
      extension: row.extension,
      mediaType: row.media_type as MediaType,
      width: row.width ?? undefined,
      height: row.height ?? undefined,
      dateAdded: row.date_added,
      dateOriginal: row.date_original ?? undefined,
      dateInferred: row.date_inferred ?? undefined,
      dateFileSystem: row.date_filesystem,
      dateTarget: row.date_target,
      dateTargetSource: row.date_target_source as
        "exif" | "filename" | "filesystem",
      hash: row.hash ?? undefined,
      exactHash: row.exact_hash ?? undefined,
      fullHash: row.full_hash ?? undefined,
      duration: row.duration ?? undefined,
      thumbnailPath: resolveThumbnailPath(row.thumbnail_path),
      dateModified: row.date_modified ?? undefined,
      quality,
      duplicateGroupId: row.duplicate_group_id ?? undefined,
      isDuplicate: Boolean(row.is_duplicate),
      isBestInDuplicateGroup: Boolean(row.is_best_in_duplicate_group),
      similarityIndex: row.similarity_index ?? undefined,
      reviewState: row.review_state as
        "pending" | "keep" | "delete" | "skipped",
      reviewedAt: row.reviewed_at ?? undefined,
      orientation: row.orientation ?? 0,
    }
  }

  /**
   * Updates similarity_index for a batch of media items in a single transaction.
   */
  public updateSimilarityIndexes(
    updates: { id: string; similarityIndex: number }[]
  ): void {
    if (updates.length === 0) return
    const db = this.getDb()
    const stmt = db.prepare(`
      UPDATE media_items
      SET similarity_index = $similarityIndex
      WHERE id = $id
    `)

    const transaction = db.transaction((itemsToUpdate) => {
      for (const item of itemsToUpdate) {
        stmt.run({
          id: item.id,
          similarityIndex: item.similarityIndex,
        })
      }
    })

    transaction(updates)
  }

  /**
   * Inserts or updates a list of MediaItems in a single fast database transaction.
   */
  public upsertMany(items: MediaItem[]): void {
    const db = this.getDb()

    const insertStmt = db.prepare(`
      INSERT INTO media_items (
        id, path, name, size, extension, media_type, width, height,
        date_added, date_original, date_inferred, date_filesystem,
        date_target, date_target_source, hash, exact_hash, duration, thumbnail_path, date_modified,
        blur_score, brightness, is_dark, is_blurry, is_screenshot, is_small, composite_score,
        duplicate_group_id, is_duplicate, is_best_in_duplicate_group, similarity_index, review_state, reviewed_at, orientation,
        peak_brightness, contrast
      ) VALUES (
        $id, $path, $name, $size, $extension, $mediaType, $width, $height,
        $dateAdded, $dateOriginal, $dateInferred, $dateFileSystem,
        $dateTarget, $dateTargetSource, $hash, $exactHash, $duration, $thumbnailPath, $dateModified,
        $blurScore, $brightness, $isDark, $isBlurry, $isScreenshot, $isSmall, $compositeScore,
        $duplicateGroupId, $isDuplicate, $isBestInDuplicateGroup, $similarityIndex, $reviewState, $reviewedAt, $orientation,
        $peakBrightness, $contrast
      )
      ON CONFLICT(id) DO UPDATE SET
        path = excluded.path,
        name = excluded.name,
        size = excluded.size,
        extension = excluded.extension,
        media_type = excluded.media_type,
        width = excluded.width,
        height = excluded.height,
        date_original = excluded.date_original,
        date_inferred = excluded.date_inferred,
        date_filesystem = excluded.date_filesystem,
        date_target = excluded.date_target,
        date_target_source = excluded.date_target_source,
        hash = excluded.hash,
        exact_hash = excluded.exact_hash,
        duration = excluded.duration,
        thumbnail_path = excluded.thumbnail_path,
        date_modified = excluded.date_modified,
        blur_score = excluded.blur_score,
        brightness = excluded.brightness,
        is_dark = excluded.is_dark,
        is_blurry = excluded.is_blurry,
        is_screenshot = excluded.is_screenshot,
        is_small = excluded.is_small,
        composite_score = excluded.composite_score,
        duplicate_group_id = excluded.duplicate_group_id,
        is_duplicate = excluded.is_duplicate,
        is_best_in_duplicate_group = excluded.is_best_in_duplicate_group,
        similarity_index = COALESCE(excluded.similarity_index, media_items.similarity_index),
        orientation = COALESCE(excluded.orientation, media_items.orientation),
        peak_brightness = excluded.peak_brightness,
        contrast = excluded.contrast,
        full_hash = CASE
          WHEN media_items.date_modified IS excluded.date_modified AND media_items.size = excluded.size
          THEN media_items.full_hash
        END
    `)

    const transaction = db.transaction((batchItems: MediaItem[]) => {
      for (const item of batchItems) {
        insertStmt.run({
          id: item.id,
          path: item.path,
          name: item.name,
          size: item.size,
          extension: item.extension,
          mediaType: item.mediaType,
          width: item.width ?? null,
          height: item.height ?? null,
          dateAdded: item.dateAdded,
          dateOriginal: item.dateOriginal ?? null,
          dateInferred: item.dateInferred ?? null,
          dateFileSystem: item.dateFileSystem,
          dateTarget: item.dateTarget,
          dateTargetSource: item.dateTargetSource,
          hash: item.hash ?? null,
          exactHash: item.exactHash ?? null,
          duration: item.duration ?? null,
          thumbnailPath: item.thumbnailPath ?? null,
          dateModified: item.dateModified ?? null,
          blurScore: item.quality?.blurScore ?? null,
          brightness: item.quality?.brightness ?? null,
          isDark: item.quality ? (item.quality.isDark ? 1 : 0) : 0,
          isBlurry: item.quality ? (item.quality.isBlurry ? 1 : 0) : 0,
          isScreenshot: item.quality ? (item.quality.isScreenshot ? 1 : 0) : 0,
          isSmall: item.quality ? (item.quality.isSmall ? 1 : 0) : 0,
          compositeScore: item.quality?.compositeScore ?? null,
          duplicateGroupId: item.duplicateGroupId ?? null,
          isDuplicate: item.isDuplicate ? 1 : 0,
          isBestInDuplicateGroup: item.isBestInDuplicateGroup ? 1 : 0,
          similarityIndex: item.similarityIndex ?? null,
          reviewState: item.reviewState,
          reviewedAt: item.reviewedAt ?? null,
          orientation: item.orientation ?? 0,
          peakBrightness: item.quality?.peakBrightness ?? null,
          contrast: item.quality?.contrast ?? null,
        })
      }
    })

    transaction(items)
  }

  /** Whether the library has an item at exactly this file path. */
  public hasPath(filePath: string): boolean {
    const collate = process.platform === "linux" ? "" : "COLLATE NOCASE"
    const canonical = toCanonicalPath(filePath)
    return Boolean(
      this.getDb()
        .prepare(`SELECT 1 FROM media_items WHERE path = ? ${collate} OR path = ? ${collate}`)
        // Backslash rows remain until the path migration has run
        .get(canonical, canonical.replace(/\//g, "\\"))
    )
  }

  /** Records whole-file hashes, used to confirm that large exact-duplicate candidates really match. */
  public setFullHashes(updates: { id: string; fullHash: string }[]): void {
    const db = this.getDb()
    const stmt = db.prepare("UPDATE media_items SET full_hash = ? WHERE id = ?")
    db.transaction(() => {
      for (const u of updates) stmt.run(u.fullHash, u.id)
    })()
  }

  /**
   * Retrieves all scanned media items across all library folders.
   */
  public getAll(): MediaItem[] {
    return this.getByFolderPath("all")
  }

  /** Every id, newest first. */
  public getAllIds(): string[] {
    return this.getDb()
      .prepare("SELECT id FROM media_items ORDER BY date_target DESC")
      .all()
      .map((row) => (row as { id: string }).id)
  }

  /**
   * Retrieves a single MediaItem by its unique ID.
   */
  public getById(id: string): MediaItem | null {
    const db = this.getDb()
    const stmt = db.prepare(`SELECT * FROM media_items WHERE id = ?`)
    const row = stmt.get(id)
    if (!row) return null
    return this.rowToMediaItem(row)
  }

  /**
   * Retrieves multiple MediaItems by their IDs in a single query.
   * Uses chunked IN clauses to respect SQLite parameter limits.
   */
  public getByIds(ids: string[]): Map<string, MediaItem> {
    if (ids.length === 0) return new Map()
    const db = this.getDb()
    const result = new Map<string, MediaItem>()
    const chunkSize = 500

    for (let i = 0; i < ids.length; i += chunkSize) {
      const chunk = ids.slice(i, i + chunkSize)
      const placeholders = chunk.map(() => "?").join(",")
      const stmt = db.prepare(
        `SELECT * FROM media_items WHERE id IN (${placeholders})`
      )
      const rows = stmt.all(...chunk)
      for (const row of rows) {
        const item = this.rowToMediaItem(row)
        result.set(item.id, item)
      }
    }

    return result
  }

  /**
   * Retrieves all scanned media items inside a target root directory path (including subdirectories).
   */
  public getByFolderPath(folderPath: string): MediaItem[] {
    const db = this.getDb()
    if (folderPath.toLowerCase() === "all") {
      const stmt = db.prepare(`
        SELECT * FROM media_items 
        ORDER BY date_target DESC
      `)
      const rows = stmt.all()
      return rows.map((row) => this.rowToMediaItem(row))
    }

    // Match exact folder or any items inside folder subdirectories (forward and backslash formats)
    const forwardPath = folderPath.replace(/\\/g, "/").replace(/\/+$/, "")
    const backPath = folderPath.replace(/\//g, "\\").replace(/\\+$/, "")
    const forwardEscaped = forwardPath.replace(/[!%_]/g, "!$&")
    const backEscaped = backPath.replace(/[!%_]/g, "!$&")

    const forwardSub = `${forwardEscaped}/%`
    const backSub = `${backEscaped}\\%`

    const stmt = db.prepare(`
       SELECT * FROM media_items 
       WHERE (
         path COLLATE NOCASE = ?
         OR path COLLATE NOCASE = ?
         OR path COLLATE NOCASE LIKE ? ESCAPE '!'
         OR path COLLATE NOCASE LIKE ? ESCAPE '!'
       )
       ORDER BY date_target DESC
     `)

    const rows = stmt.all(forwardPath, backPath, forwardSub, backSub)
    return rows.map((row) => this.rowToMediaItem(row))
  }

  /**
   * Retrieves all MediaItems residing in any of the specified folder paths.
   */
  public getByFolderPaths(folderPaths: string[] | string): MediaItem[] {
    const paths = Array.isArray(folderPaths) ? folderPaths : [folderPaths]
    if (paths.includes("all") || paths.length === 0) {
      return this.getAll()
    }
    const itemMap = new Map<string, MediaItem>()
    for (const p of paths) {
      const items = this.getByFolderPath(p)
      for (const item of items) {
        itemMap.set(item.id, item)
      }
    }
    return Array.from(itemMap.values())
  }

  /**
   * Retrieves a hierarchy of indexed folders and subfolders under the specified root paths,
   * along with the media item counts inside each folder and its subdirectories.
   */
  public getFolderTree(rootPaths: string[]): LibraryFolderItem[] {
    const db = this.getDb()
    const stmt = db.prepare(`SELECT path FROM media_items`)
    const rows = stmt.all() as Array<{ path: string }>

    const dirCountMap = new Map<string, number>()
    const allDirs = new Set<string>()

    for (const root of rootPaths) {
      const normRoot = root.replace(/\\/g, "/").replace(/\/+$/, "")
      allDirs.add(normRoot)
    }

    for (const row of rows) {
      const normPath = row.path.replace(/\\/g, "/")
      const lastSlash = normPath.lastIndexOf("/")
      if (lastSlash === -1) continue
      let dir = normPath.substring(0, lastSlash)

      while (dir.length > 0) {
        const lower = dir.toLowerCase()
        dirCountMap.set(lower, (dirCountMap.get(lower) || 0) + 1)
        allDirs.add(dir)
        const nextSlash = dir.lastIndexOf("/")
        if (nextSlash === -1) break
        dir = dir.substring(0, nextSlash)
      }
    }

    const result: LibraryFolderItem[] = []

    for (const root of rootPaths) {
      const normRoot = root.replace(/\\/g, "/").replace(/\/+$/, "")
      const rootDirs = Array.from(allDirs)
        .filter((d) => {
          const dl = d.toLowerCase()
          const rl = normRoot.toLowerCase()
          return dl === rl || dl.startsWith(rl + "/")
        })
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))

      for (const dir of rootDirs) {
        const isRoot = dir.toLowerCase() === normRoot.toLowerCase()
        const relPath = isRoot ? "" : dir.substring(normRoot.length + 1)
        const depth = isRoot ? 0 : relPath.split("/").length
        const name = isRoot
          ? root.split(/[\\/]/).pop() || root
          : dir.split("/").pop() || dir

        result.push({
          path: dir.replace(/\//g, "\\"),
          name,
          rootPath: root,
          depth,
          itemCount: dirCountMap.get(dir.toLowerCase()) || 0,
          isRoot,
        })
      }
    }

    return result
  }

  /**
   * Updates a single item's review status
   */
  public updateReviewState(
    mediaId: string,
    state: "pending" | "keep" | "delete" | "skipped",
    reviewedAt?: string
  ): void {
    const db = this.getDb()
    const stmt = db.prepare(`
      UPDATE media_items 
      SET review_state = ?, reviewed_at = ? 
      WHERE id = ?
    `)
    stmt.run(state, reviewedAt ?? null, mediaId)
  }

  /**
   * Updates multiple review actions at once
   */
  public updateReviewStatesBatch(
    updates: {
      mediaId: string
      state: "keep" | "delete" | "skipped" | "pending"
    }[],
    reviewedAt?: string
  ): void {
    const db = this.getDb()
    const stmt = db.prepare(`
      UPDATE media_items 
      SET review_state = ?, reviewed_at = ? 
      WHERE id = ?
    `)

    const transaction = db.transaction((batch: typeof updates) => {
      for (const update of batch) {
        const timestamp =
          update.state === "pending" ? null : (reviewedAt ?? null)
        stmt.run(update.state, timestamp, update.mediaId)
      }
    })

    transaction(updates)
  }

  /**
   * Updates an item's orientation in degrees (0, 90, 180, 270)
   */
  public updateOrientation(idOrPath: string, orientation: number): void {
    const db = this.getDb()
    const stmt = db.prepare(`
      UPDATE media_items 
      SET orientation = ? 
      WHERE id = ? OR path = ?
    `)
    stmt.run(orientation, idOrPath, toCanonicalPath(idOrPath))
  }

  /**
   * Deletes scanned metadata for files that were physically removed/moved,
   * and cleans up their corresponding thumbnail and frame cache files.
   */
  public deleteMany(paths: string[]): void {
    if (!paths || paths.length === 0) return
    const db = this.getDb()

    // 1. Fetch matching items before deletion to clean up their disk cache
    const findStmt = db.prepare(`
      SELECT id, thumbnail_path as thumbnailPath
      FROM media_items 
      WHERE path = ? 
         OR path = ? 
         OR path COLLATE NOCASE = ? 
         OR path COLLATE NOCASE = ?
    `)

    const itemsToPurge: Array<{ id: string; thumbnailPath?: string | null }> = []
    for (const p of paths) {
      const forwardSlash = p.replace(/\\/g, "/")
      const backSlash = p.replace(/\//g, "\\")
      const rows = findStmt.all(p, forwardSlash, backSlash, forwardSlash) as Array<{
        id: string
        thumbnailPath?: string | null
      }>
      if (rows && rows.length > 0) {
        itemsToPurge.push(...rows)
      }
    }

    const stmt = db.prepare(`
      DELETE FROM media_items 
      WHERE path = ? 
         OR path = ? 
         OR path COLLATE NOCASE = ? 
         OR path COLLATE NOCASE = ?
    `)

    const transaction = db.transaction((pathList: string[]) => {
      for (const p of pathList) {
        const forwardSlash = p.replace(/\\/g, "/")
        const backSlash = p.replace(/\//g, "\\")
        stmt.run(p, forwardSlash, backSlash, forwardSlash)
      }
      try {
        db.prepare("DELETE FROM session_decisions WHERE media_id NOT IN (SELECT id FROM media_items)").run()
        db.prepare("DELETE FROM undo_actions WHERE media_id NOT IN (SELECT id FROM media_items)").run()
      } catch {
        // ignore if tables not yet populated
      }
    })

    transaction(paths)

    // 2. Asynchronously purge thumbnail and frame files from disk
    if (itemsToPurge.length > 0) {
      for (const item of itemsToPurge) {
        purgeMediaThumbnailFiles(item.id, item.thumbnailPath).catch(() => {})
      }
    }
  }

  /**
   * Updates paths and names in-place for files that were moved on disk,
   * preserving foreign key relationships like AI embeddings.
   */
  public updateMovedFiles(
    moves: Array<{
      oldPath: string
      newPath: string
      newName: string
      newExtension: string
    }>
  ): void {
    if (!moves || moves.length === 0) return
    const db = this.getDb()
    const findExact = db.prepare("SELECT id FROM media_items WHERE path = ?")
    const findNoCase = db.prepare("SELECT id FROM media_items WHERE path = ? COLLATE NOCASE")
    const collate = process.platform === "linux" ? "" : "COLLATE NOCASE"
    const deleteStale = db.prepare(
      `DELETE FROM media_items WHERE id <> ? AND (id = ? OR path = ? ${collate})`
    )
    const update = db.prepare(
      "UPDATE media_items SET path = ?, name = ?, extension = ? WHERE id = ?"
    )

    const transaction = db.transaction((moveList: typeof moves) => {
      for (const m of moveList) {
        const oldPath = toCanonicalPath(m.oldPath)
        // The stored form may still use backslashes if the path migration has not run
        const row = (findExact.get(oldPath) ??
          findExact.get(m.oldPath) ??
          findNoCase.get(oldPath) ??
          findNoCase.get(oldPath.replace(/\//g, "\\"))) as
          | { id: string }
          | undefined
        if (!row) continue
        const newPath = toCanonicalPath(m.newPath)
        const newId = mediaIdForPath(newPath)
        // A row left over for the target path describes a file that is no longer there
        deleteStale.run(row.id, newId, newPath)
        update.run(newPath, m.newName, m.newExtension, row.id)
        rekeyMedia(db, row.id, newId)
      }
    })

    transaction(moves)
  }

  /**
   * Recomputes the quality flags and score with the same function the scan uses,
   * after the quality settings have changed.
   */
  public recalibrateQualityThresholds(
    thresholds: AppSettings["quality"],
    previousDarknessThreshold: number
  ): void {
    const db = this.getDb()
    const rows = db
      .prepare(`
        SELECT id, name, size, width, height, media_type, blur_score, brightness,
               peak_brightness, contrast, is_dark, composite_score
        FROM media_items
        WHERE blur_score IS NOT NULL AND brightness IS NOT NULL
      `)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .all() as any[]
    const update = db.prepare(
      "UPDATE media_items SET is_blurry = ?, is_dark = ?, is_screenshot = ?, is_small = ?, composite_score = ? WHERE id = ?"
    )

    db.transaction(() => {
      for (const row of rows) {
        // Rows scanned before peak and contrast were stored cannot be re-judged on them. Keep the
        // earlier verdict where the brightness test alone already passed at the old threshold.
        let dark: boolean | undefined
        if (row.peak_brightness === null) {
          if (row.brightness < previousDarknessThreshold) dark = Boolean(row.is_dark)
          else if (row.composite_score >= 85) dark = false
        }
        const quality = evaluateQuality({
          blurScore: row.blur_score,
          brightness: row.brightness,
          peakBrightness: row.peak_brightness ?? undefined,
          contrast: row.contrast ?? undefined,
          width: row.width ?? undefined,
          height: row.height ?? undefined,
          size: row.size,
          filename: row.name,
          dark: dark === undefined ? undefined : dark && row.brightness < thresholds.darknessThreshold,
          thresholds:
            row.media_type === "video"
              ? { ...thresholds, screenshotDetection: false }
              : thresholds,
        })
        update.run(
          quality.isBlurry ? 1 : 0,
          quality.isDark ? 1 : 0,
          quality.isScreenshot ? 1 : 0,
          quality.isSmall ? 1 : 0,
          quality.compositeScore,
          row.id
        )
      }
    })()
  }

  /**
   * Clears database metadata for a folder path and purges cached thumbnails on disk.
   */
  public clearByFolder(folderPath: string): void {
    const db = this.getDb()
    let itemsToPurge: Array<{ id: string; thumbnailPath?: string | null }> = []

    if (folderPath.toLowerCase() === "all") {
      try {
        itemsToPurge = db
          .prepare("SELECT id, thumbnail_path as thumbnailPath FROM media_items")
          .all() as Array<{ id: string; thumbnailPath?: string | null }>
      } catch {
        // ignore
      }

      const stmt = db.prepare("DELETE FROM media_items")
      stmt.run()
      try {
        db.prepare("DELETE FROM session_decisions").run()
        db.prepare("DELETE FROM undo_actions").run()
      } catch {
        // ignore
      }
    } else {
      const forwardPath = folderPath.replace(/\\/g, "/").replace(/\/+$/, "")
      const backPath = folderPath.replace(/\//g, "\\").replace(/\\+$/, "")
      const forwardEscaped = forwardPath.replace(/[!%_]/g, "!$&")
      const backEscaped = backPath.replace(/[!%_]/g, "!$&")

      const forwardSub = `${forwardEscaped}/%`
      const backSub = `${backEscaped}\\%`

      try {
        itemsToPurge = db
          .prepare(`
            SELECT id, thumbnail_path as thumbnailPath
            FROM media_items 
            WHERE (
              path COLLATE NOCASE = ?
              OR path COLLATE NOCASE = ?
              OR path COLLATE NOCASE LIKE ? ESCAPE '!'
              OR path COLLATE NOCASE LIKE ? ESCAPE '!'
            )
          `)
          .all(forwardPath, backPath, forwardSub, backSub) as Array<{
          id: string
          thumbnailPath?: string | null
        }>
      } catch {
        // ignore
      }

      const stmt = db.prepare(`
        DELETE FROM media_items 
        WHERE (
          path COLLATE NOCASE = ?
          OR path COLLATE NOCASE = ?
          OR path COLLATE NOCASE LIKE ? ESCAPE '!'
          OR path COLLATE NOCASE LIKE ? ESCAPE '!'
        )
      `)
      stmt.run(forwardPath, backPath, forwardSub, backSub)
      try {
        db.prepare("DELETE FROM session_decisions WHERE media_id NOT IN (SELECT id FROM media_items)").run()
        db.prepare("DELETE FROM undo_actions WHERE media_id NOT IN (SELECT id FROM media_items)").run()
      } catch {
        // ignore
      }
    }

    if (itemsToPurge.length > 0) {
      for (const item of itemsToPurge) {
        purgeMediaThumbnailFiles(item.id, item.thumbnailPath).catch(() => {})
      }
    }
  }

  /**
   * Resets all review states in a folder to pending.
   */
  public resetReviewStatesByFolder(folderPath: string): void {
    const db = this.getDb()
    if (folderPath.toLowerCase() === "all") {
      const stmt = db.prepare(`
        UPDATE media_items 
        SET review_state = 'pending', reviewed_at = NULL
      `)
      stmt.run()
      return
    }
    const forwardPath = folderPath.replace(/\\/g, "/").replace(/\/+$/, "")
    const backPath = folderPath.replace(/\//g, "\\").replace(/\\+$/, "")
    const forwardEscaped = forwardPath.replace(/[!%_]/g, "!$&")
    const backEscaped = backPath.replace(/[!%_]/g, "!$&")

    const forwardSub = `${forwardEscaped}/%`
    const backSub = `${backEscaped}\\%`

    const stmt = db.prepare(`
      UPDATE media_items 
      SET review_state = 'pending', reviewed_at = NULL 
      WHERE (
        path COLLATE NOCASE = ?
        OR path COLLATE NOCASE = ?
        OR path COLLATE NOCASE LIKE ? ESCAPE '!'
        OR path COLLATE NOCASE LIKE ? ESCAPE '!'
      )
    `)
    stmt.run(forwardPath, backPath, forwardSub, backSub)
  }

  /**
   * Pending File Changes database operations for persistent rescan tracking across app restarts.
   */
  public getPendingChanges(
    rootPath: string
  ): { filePath: string; changeType: "added" | "deleted" | "modified" }[] {
    const db = this.getDb()
    const normRoot = rootPath.replace(/\\/g, "/").toLowerCase()
    const stmt = db.prepare(`
      SELECT file_path, change_type FROM pending_file_changes
      WHERE LOWER(root_path) = ?
    `)
    const rows = stmt.all(normRoot) as {
      file_path: string
      change_type: "added" | "deleted" | "modified"
    }[]
    return rows.map((r) => ({
      filePath: r.file_path,
      changeType: r.change_type,
    }))
  }

  public syncPendingChanges(
    rootPath: string,
    changes: { filePath: string; changeType: "added" | "deleted" | "modified" }[]
  ): void {
    const db = this.getDb()
    const normRoot = rootPath.replace(/\\/g, "/").toLowerCase()

    const clearStmt = db.prepare(`
      DELETE FROM pending_file_changes
      WHERE LOWER(root_path) = ?
    `)

    const insertStmt = db.prepare(`
      INSERT INTO pending_file_changes (id, root_path, file_path, change_type, timestamp)
      VALUES (?, ?, ?, ?, ?)
    `)

    const transaction = db.transaction(() => {
      clearStmt.run(normRoot)
      const now = Date.now()
      for (const change of changes) {
        const normFile = change.filePath.replace(/\\/g, "/").toLowerCase()
        const id = `${normRoot}::${normFile}`
        insertStmt.run(id, normRoot, normFile, change.changeType, now)
      }
    })

    transaction()
  }

  public clearPendingChanges(rootPath: string): void {
    const db = this.getDb()
    const normRoot = rootPath.replace(/\\/g, "/").toLowerCase()
    const stmt = db.prepare(`
      DELETE FROM pending_file_changes
      WHERE LOWER(root_path) = ?
    `)
    stmt.run(normRoot)
  }

  /**
   * Returns the total number of indexed media items across all folders.
   */
  public getTotalMediaCount(): number {
    try {
      const db = this.getDb()
      const row = db
        .prepare("SELECT COUNT(*) as count FROM media_items")
        .get() as { count?: number } | undefined
      return row?.count ?? 0
    } catch {
      return 0
    }
  }

  /**
   * Returns the existing column names for media_items via PRAGMA table_info.
   */
  public getTableColumns(): string[] {
    try {
      const db = this.getDb()
      const rows = db.pragma("table_info(media_items)") as { name: string }[]
      return rows.map((r) => r.name)
    } catch {
      return []
    }
  }

  /**
   * Returns the count of indexed items missing critical metadata columns or quality scores.
   */
  public getItemsWithMissingCriticalDataCount(): number {
    try {
      const db = this.getDb()
      const row = db
        .prepare(`
          SELECT COUNT(*) as count FROM media_items
          WHERE exact_hash IS NULL
             OR similarity_index IS NULL
             OR date_modified IS NULL
             OR orientation IS NULL
             OR composite_score IS NULL
             OR (media_type = 'video' AND duration IS NULL)
        `)
        .get() as { count?: number } | undefined
      return row?.count ?? 0
    } catch {
      return 0
    }
  }
}

