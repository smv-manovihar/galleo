import { BrowserWindow } from "electron"
import fs from "fs/promises"
import nodeFs from "fs"
import os from "os"
import path from "path"
import { MediaRepository } from "../repositories/media.repository"
import { SettingsService } from "./settings.service"
import { SettingsRepository } from "../repositories/settings.repository"
import { MetadataService, type ScanFileData } from "./metadata.service"
import { QualityService } from "./quality.service"
import { ThumbnailService } from "./thumbnail.service"
import { DuplicateService } from "./duplicate.service"
import { SimilarityService } from "./similarity.service"
import { analyzeVideoFrames } from "../infrastructure/video-processor"
import type { FrameMetrics } from "../core/quality-scoring"
import { computeFastContentHash } from "../infrastructure/file-hasher"
import { type Result, ok, fail } from "../../shared/types/results"
import { createExcludeMatcher, isSizeInRange, isWithinDepth } from "../core/exclude-patterns"
import { mediaIdForPath } from "../core/media-id"
import { pathKey as toPathKey, toCanonicalPath } from "../../shared/paths"
import type { AppSettings } from "../../shared/types/settings"
import type { MediaItem } from "../../shared/types/media"
import {
  IPC_CHANNELS,
  type FolderCountResult,
  type FileChangeEvent,
  type LibraryCompatibilityStatus,
} from "../../shared/types/ipc"
import {
  ENABLE_AI_FEATURES,
  CURRENT_INDEX_VERSION,
  DEFAULT_SIMILARITY_RADIUS,
} from "../../shared/constants"
import { initDatabase } from "../infrastructure/database"
import {
  isThumbnailCurrent,
  purgeStalePhotoThumbnails,
  purgeOrphanedCacheFiles,
  getThumbnailCacheDir,
} from "../infrastructure/image-processor"
import { storageService } from "./storage.service"
import { aiIndexerService } from "./ai-indexer.service"

export class ScannerService {
  private mediaRepository = new MediaRepository()
  private settingsService = new SettingsService()
  private settingsRepository = new SettingsRepository()
  private metadataService = new MetadataService()
  private qualityService = new QualityService()
  private thumbnailService = new ThumbnailService()
  private duplicateService = new DuplicateService()
  private similarityService = new SimilarityService()
  private aiIndexerService = aiIndexerService

  private isScanning = false
  private isCancelled = false
  private activePostProcessingPromise: Promise<void> | null = null
  private activeWatchers = new Map<string, nodeFs.FSWatcher>()
  private watchDebounceTimers = new Map<string, NodeJS.Timeout>()
  private changedFolders = new Set<string>()
  private folderChangeLogs = new Map<string, FileChangeEvent[]>()
  private folderFileBaseline = new Map<
    string,
    Map<string, { size: number; mtime: number }>
  >()
  private folderNetChanges = new Map<
    string,
    Map<string, "added" | "deleted" | "modified">
  >()
  private activeWindow: BrowserWindow | null = null

  public getIsScanning(): boolean {
    return this.isScanning
  }

  public cancelScan(): void {
    if (this.isScanning) {
      this.isCancelled = true
      this.aiIndexerService.stopIndexing()
    }
  }

  /**
   * Persists a flag in the database indicating a scan is in progress.
   * Used to detect crash-interrupted scans on next app startup.
   */
  private markScanInProgress(): void {
    try {
      const db = initDatabase()
      db.prepare(`
        INSERT INTO settings (key, value)
        VALUES ('scan_in_progress', '1')
        ON CONFLICT(key) DO UPDATE SET value = '1'
      `).run()
    } catch {
      // Non-critical — best-effort crash detection
    }
  }

  public clearScanInProgress(): void {
    try {
      const db = initDatabase()
      db.prepare(`DELETE FROM settings WHERE key = 'scan_in_progress'`).run()
    } catch {
      // Non-critical
    }
  }

  public isScanInterrupted(): boolean {
    try {
      const db = initDatabase()
      const row = db.prepare(`SELECT value FROM settings WHERE key = 'scan_in_progress'`).get() as { value: string } | undefined
      return row?.value === "1"
    } catch {
      return false
    }
  }

  /**
   * Checks whether the indexed database schema and items are compatible with the current version of the app.
   * Detects missing columns, missing/unpopulated data for critical fields, or an outdated index version.
   */
  public async checkLibraryCompatibility(): Promise<LibraryCompatibilityStatus> {
    const totalItemsCount = this.mediaRepository.getTotalMediaCount()
    const wasScanInterrupted = this.isScanInterrupted()


    // 1. Fresh / empty library with no interrupted scan has no compatibility conflicts
    if (totalItemsCount === 0 && !wasScanInterrupted) {
      return {
        isCompatible: true,
        needsForceRescan: false,
        issueType: null,
        reasons: [],
        wasScanInterrupted: false,
        currentIndexVersion: CURRENT_INDEX_VERSION,
        lastIndexedVersion: CURRENT_INDEX_VERSION,
        missingColumns: [],
        itemsWithMissingDataCount: 0,
        totalItemsCount: 0,
      }
    }

    const reasons: string[] = []

    if (wasScanInterrupted) {
      reasons.push("The previous scan was interrupted before it could finish")
    }

    // 2. Check for missing columns in the database table schema
    const requiredColumns = [
      "id",
      "path",
      "name",
      "size",
      "extension",
      "media_type",
      "width",
      "height",
      "date_added",
      "date_filesystem",
      "date_target",
      "date_target_source",
      "exact_hash",
      "duration",
      "thumbnail_path",
      "date_modified",
      "blur_score",
      "brightness",
      "composite_score",
      "duplicate_group_id",
      "is_duplicate",
      "is_best_in_duplicate_group",
      "similarity_index",
      "review_state",
      "orientation",
    ]
    const existingColumns = new Set(
      this.mediaRepository.getTableColumns().map((c) => c.toLowerCase())
    )
    const missingColumns = requiredColumns.filter(
      (c) => !existingColumns.has(c.toLowerCase())
    )

    if (missingColumns.length > 0) {
      reasons.push(
        `Database table is missing columns: ${missingColumns.join(", ")}`
      )
    }

    // 3. Check for existing media records missing newly introduced column data
    const itemsWithMissingDataCount =
      this.mediaRepository.getItemsWithMissingCriticalDataCount()
    if (itemsWithMissingDataCount > 0) {
      reasons.push(
        `${itemsWithMissingDataCount.toLocaleString()} item${
          itemsWithMissingDataCount > 1 ? "s" : ""
        } in your library are missing updated metadata (exact hashes, video durations, rotation, or visual similarity index)`
      )
    }

    // 4. Check for indexed version vs current index version
    let lastIndexedVersion: number | null
    try {
      const db = initDatabase()
      const row = db
        .prepare("SELECT value FROM settings WHERE key = 'last_indexed_version'")
        .get() as { value: string } | undefined
      if (row?.value) {
        const parsed = parseInt(row.value, 10)
        lastIndexedVersion = isNaN(parsed) ? null : parsed
      } else {
        lastIndexedVersion = null
      }
    } catch {
      lastIndexedVersion = null
    }

    const hasVersionMismatch =
      lastIndexedVersion === null || lastIndexedVersion < CURRENT_INDEX_VERSION

    if (lastIndexedVersion === null) {
      reasons.push(
        `Library was indexed with a legacy version prior to index v${CURRENT_INDEX_VERSION}`
      )
    } else if (lastIndexedVersion < CURRENT_INDEX_VERSION) {
      reasons.push(
        `Library index version (v${lastIndexedVersion}) is older than required index version (v${CURRENT_INDEX_VERSION})`
      )
    }

    const needsForceRescan = reasons.length > 0

    let issueType: "interrupted" | "version_mismatch" | "missing_data" | null =
      null
    if (wasScanInterrupted) {
      issueType = "interrupted"
    } else if (missingColumns.length > 0 || itemsWithMissingDataCount > 0) {
      issueType = "missing_data"
    } else if (hasVersionMismatch && totalItemsCount > 0) {
      issueType = "version_mismatch"
    }

    return {
      isCompatible: !needsForceRescan,
      needsForceRescan,
      issueType,
      reasons,
      wasScanInterrupted,
      currentIndexVersion: CURRENT_INDEX_VERSION,
      lastIndexedVersion,
      missingColumns,
      itemsWithMissingDataCount,
      totalItemsCount,
    }
  }




  private isAtOrBelow(filePath: string, folder: string): boolean {
    const key = this.normalizePath(filePath)
    const base = this.normalizePath(folder).replace(/\/+$/, "")
    return key === base || key.startsWith(`${base}/`)
  }

  /**
   * Initializes or refreshes the baseline file map for a root folder from the SQLite database.
   */
  private normalizePath(p: string): string {
    return toPathKey(p)
  }

  /**
   * Initializes or refreshes the baseline file map for a root folder from the SQLite database.
   */
  private initFolderBaseline(rootPath: string): Map<string, { size: number; mtime: number }> {
    const normRoot = this.normalizePath(rootPath)
    const dbItems = this.mediaRepository.getByFolderPath(rootPath)
    const map = new Map<string, { size: number; mtime: number }>()
    for (const item of dbItems) {
      if (item.path) {
        const normPath = this.normalizePath(item.path)
        const mtimeNum = item.dateModified
          ? typeof item.dateModified === "number"
            ? item.dateModified
            : new Date(item.dateModified).getTime()
          : 0
        map.set(normPath, {
          size: item.size,
          mtime: mtimeNum,
        })
      }
    }
    this.folderFileBaseline.set(normRoot, map)

    // Restore any persisted pending changes from SQLite DB across app restarts
    const persisted = this.mediaRepository.getPendingChanges(rootPath)
    if (persisted.length > 0) {
      let netChangesMap = this.folderNetChanges.get(normRoot)
      if (!netChangesMap) {
        netChangesMap = new Map()
        this.folderNetChanges.set(normRoot, netChangesMap)
      }
      for (const item of persisted) {
        netChangesMap.set(this.normalizePath(item.filePath), item.changeType)
      }
      this.changedFolders.add(normRoot)

      const logs: FileChangeEvent[] = []
      for (const [p, type] of netChangesMap.entries()) {
        logs.push({
          timestamp: Date.now(),
          type,
          path: p,
          filename: path.basename(p),
        })
      }
      this.folderChangeLogs.set(normRoot, logs)
    }

    return map
  }

  /**
   * Listens for filesystem changes across configured root folders using native OS watchers.
   * Performs an immediate initial background count and automatically re-counts media files when
   * changes are detected (debounced to avoid performance impact).
   */
  public watchFolders(window: BrowserWindow, rootPaths: string[]): void {
    this.activeWindow = window
    const normRootPaths = rootPaths.map((p) => this.normalizePath(p))

    // Stop watchers for paths no longer in settings
    for (const [watchedPath, watcher] of this.activeWatchers.entries()) {
      if (!normRootPaths.includes(watchedPath)) {
        try {
          watcher.close()
        } catch {
          // Ignore close errors
        }
        this.activeWatchers.delete(watchedPath)
        this.changedFolders.delete(watchedPath)
        this.folderChangeLogs.delete(watchedPath)
        this.folderFileBaseline.delete(watchedPath)
        this.folderNetChanges.delete(watchedPath)
        const timer = this.watchDebounceTimers.get(watchedPath)
        if (timer) clearTimeout(timer)
        this.watchDebounceTimers.delete(watchedPath)
      }
    }

    // Set up native OS watcher for each root folder
    for (const rootPath of rootPaths) {
      const normRoot = this.normalizePath(rootPath)
      if (this.activeWatchers.has(normRoot)) continue
      try {
        if (!nodeFs.existsSync(rootPath)) continue
        this.initFolderBaseline(rootPath)
        if (!this.folderNetChanges.has(normRoot)) {
          this.folderNetChanges.set(normRoot, new Map())
        }

        const watcher = nodeFs.watch(rootPath, { recursive: true }, async (_eventType, filename) => {
          if (!filename) return

          const settings = this.settingsService.getSettings()
          const supportedExts = new Set(
            settings.scanning.supportedExtensions.map((e) =>
              e.toLowerCase().replace(/^\./, "")
            )
          )
          const ext = path.extname(filename).toLowerCase().replace(/^\./, "")

          // Ignore files that are not supported media extensions
          if (!ext || !supportedExts.has(ext)) {
            return
          }

          const fullPath = path.join(rootPath, filename)
          if (!isWithinDepth(filename.split(/[\\/]/).length - 1, settings.scanning)) return

          const isExcluded = createExcludeMatcher(settings.scanning.excludePatterns)
          if (isExcluded(fullPath, rootPath)) {
            return
          }

          const pathKey = this.normalizePath(fullPath)

          let baselineMap = this.folderFileBaseline.get(normRoot)
          if (!baselineMap) {
            baselineMap = this.initFolderBaseline(rootPath)
          }

          const baseline = baselineMap.get(pathKey)
          const initialExisted = !!baseline

          const exists = nodeFs.existsSync(fullPath)
          let netChangesMap = this.folderNetChanges.get(normRoot)
          if (!netChangesMap) {
            netChangesMap = new Map()
            this.folderNetChanges.set(normRoot, netChangesMap)
          }

          if (exists) {
            try {
              const stat = await fs.stat(fullPath)
              if (initialExisted && baseline) {
                // If file size AND mtime match DB baseline (within 2s tolerance), file is in baseline state
                const mtimeDiff = Math.abs(stat.mtimeMs - baseline.mtime)
                if (stat.size === baseline.size && (baseline.mtime === 0 || mtimeDiff < 2000)) {
                  netChangesMap.delete(pathKey)
                } else {
                  netChangesMap.set(pathKey, "modified")
                }
              } else if (isSizeInRange(stat.size, settings.scanning)) {
                // File didn't exist in baseline
                netChangesMap.set(pathKey, "added")
              }
            } catch {
              // Ignore stat read race
            }
          } else {
            // File does not exist on disk
            if (initialExisted) {
              netChangesMap.set(pathKey, "deleted")
            } else {
              // Added then deleted - net effect 0
              netChangesMap.delete(pathKey)
            }
          }

          // Evaluate net changes
          if (netChangesMap.size === 0) {
            this.changedFolders.delete(normRoot)
            this.folderChangeLogs.delete(normRoot)
          } else {
            this.changedFolders.add(normRoot)
            const logs: FileChangeEvent[] = []
            for (const [p, type] of netChangesMap.entries()) {
              logs.push({
                timestamp: Date.now(),
                type,
                path: p,
                filename: path.basename(p),
              })
            }
            this.folderChangeLogs.set(normRoot, logs)
          }

          const existingTimer = this.watchDebounceTimers.get(normRoot)
          if (existingTimer) clearTimeout(existingTimer)

          const newTimer = setTimeout(async () => {
            const win = this.activeWindow
            if (!win || !this.isWindowAlive(win)) return
            try {
              // Batched DB transaction write: sync all pending changes for this root folder at once
              const currentNetMap = this.folderNetChanges.get(normRoot)
              if (currentNetMap && currentNetMap.size > 0) {
                const changes = Array.from(currentNetMap.entries()).map(([p, type]) => ({
                  filePath: p,
                  changeType: type,
                }))
                this.mediaRepository.syncPendingChanges(rootPath, changes)
              } else {
                this.mediaRepository.clearPendingChanges(rootPath)
              }

              const counts = await this.countMediaFiles([rootPath])
              if (this.activeWindow && this.isWindowAlive(this.activeWindow)) {
                this.activeWindow.webContents.send(
                  IPC_CHANNELS.SCAN_FOLDER_COUNTS_UPDATED,
                  counts
                )
              }
            } catch {
              // Ignore background count errors
            }
          }, 1500)

          this.watchDebounceTimers.set(normRoot, newTimer)
        })
        this.activeWatchers.set(normRoot, watcher)
      } catch {
        // Fallback gracefully if recursive watch is unsupported or denied
      }
    }

    // Initial background count on startup
    if (rootPaths.length > 0) {
      this.countMediaFiles(rootPaths)
        .then((counts) => {
          if (this.activeWindow && this.isWindowAlive(this.activeWindow)) {
            this.activeWindow.webContents.send(
              IPC_CHANNELS.SCAN_FOLDER_COUNTS_UPDATED,
              counts
            )
          }
        })
        .catch(() => {})
    }
  }

  /**
   * Checks whether the BrowserWindow is still usable before emitting IPC events.
   */
  private isWindowAlive(window: BrowserWindow): boolean {
    return !window.isDestroyed() && !window.webContents.isDestroyed()
  }

  /**
   * Main scan orchestration method. Recursively scans folders, processes files, and updates DB/UI.
   */
  public async scanFolders(
    rootPaths: string[],
    window: BrowserWindow,
    forceRescan: boolean = false
  ): Promise<Result<void>> {
    if (this.isScanning) {
      return fail({ code: "UNKNOWN", message: "Scan already in progress" })
    }

    if (this.activePostProcessingPromise) {
      await this.activePostProcessingPromise.catch(() => {})
      this.activePostProcessingPromise = null
    }

    this.isScanning = true
    this.isCancelled = false
    this.markScanInProgress()

    try {
      const settings = this.settingsService.getSettings()
      const supportedExtensions = new Set(
        settings.scanning.supportedExtensions.map((ext) => ext.toLowerCase())
      )

      // 1. Discover all file paths asynchronously
      const scanList: ScanFileData[] = []
      // Folders and files that exist in the library but could not be looked at this time
      const unreadable: string[] = []
      let unreadableRoots: string[] = []

      for (const root of rootPaths) {
        if (this.isCancelled) break
        await this.discoverFiles(
          root,
          supportedExtensions,
          settings.scanning,
          scanList,
          unreadable
        )
      }

      // 2. Build existingDbItemsMap ONCE from ALL root paths before processing begins.
      //    This ensures we know all currently stored DB items for pruning deleted or excluded files.
      const existingDbItemsMap = new Map<string, MediaItem>()
      for (const root of rootPaths) {
        const dbItems = this.mediaRepository.getByFolderPath(root)
        for (const item of dbItems) {
          const key = this.normalizePath(item.path)
          // Two rows of one file exist until the path migration has run; upsert into the
          // forward-slash one, as writing that path into the other would break UNIQUE(path)
          if (existingDbItemsMap.get(key)?.path === toCanonicalPath(item.path)) continue
          existingDbItemsMap.set(key, item)
        }
      }

      // Cache hits are skipped on forceRescan to force fresh thumbnailing & metadata re-extraction
      const cacheMap = forceRescan
        ? new Map<string, MediaItem>()
        : existingDbItemsMap

      // Track discovered paths for pruning deleted/excluded files later
      const discoveredPaths = new Set<string>(
        scanList.map((f) => this.normalizePath(f.path))
      )

      let failedCount = 0

      if (!this.isCancelled) {
        const totalCount = scanList.length
        let scannedCount = 0
        let lastProgressTime = 0
        const batchSize = settings.performance.scanBatchSize || 50
        const configuredConcurrency = Math.max(
          1,
          typeof settings.performance.maxConcurrentOps === "number" &&
            settings.performance.maxConcurrentOps > 0
            ? settings.performance.maxConcurrentOps
            : 4
        )
        // Each in-flight job holds at most one reduced-size photo decode (sharp) or one keyframe-only
        // ffmpeg decode (2 threads, 120px and 480px output), a few hundred MB at worst. Budget ~1.5 GB of system
        // RAM per slot so 8 GB machines get 4 slots instead of the full core count.
        const memoryBoundConcurrency = Math.max(
          1,
          Math.floor(os.totalmem() / (1.5 * 1024 ** 3))
        )
        const concurrency = Math.min(configuredConcurrency, memoryBoundConcurrency)

        const sendProgressThrottled = (file: ScanFileData, force = false) => {
          const now = Date.now()
          if (force || now - lastProgressTime >= 100) {
            lastProgressTime = now
            if (this.isWindowAlive(window)) {
              window.webContents.send(IPC_CHANNELS.SCAN_PROGRESS, {
                scannedCount,
                totalCount,
                currentFile: file.name,
                items: [],
              })
            }
          }
        }

        // Buffer items across batches to reduce SQLite WAL transaction commit frequency
        const dbBuffer: MediaItem[] = []

        // 3. Process discovered files in batches, with up to `concurrency` files in-flight at once
        for (let i = 0; i < totalCount; i += batchSize) {
          if (this.isCancelled) break

          const batch = scanList.slice(i, i + batchSize)
          const processedItems: MediaItem[] = []

          await this.processWithConcurrency(
            batch,
            concurrency,
            async (file) => {
              if (this.isCancelled) return

              try {
                // Keep the stored id of a known file so the upsert updates its row
                file.id = existingDbItemsMap.get(this.normalizePath(file.path))?.id ?? file.id
                const cached = cacheMap.get(this.normalizePath(file.path))
                const isOldThumb =
                  cached &&
                  cached.thumbnailPath &&
                  !isThumbnailCurrent(cached.thumbnailPath, file.mediaType)

                if (isOldThumb && cached?.thumbnailPath) {
                  fs.unlink(cached.thumbnailPath).catch(() => {})
                }

                const fileMtimeMs = new Date(file.mtime).getTime()
                const cachedMtimeMs = cached?.dateModified
                  ? typeof cached.dateModified === "number"
                    ? cached.dateModified
                    : new Date(cached.dateModified).getTime()
                  : 0

                const isMtimeMatch =
                  cached &&
                  (cached.dateModified === file.mtime ||
                    (cachedMtimeMs > 0 && Math.abs(cachedMtimeMs - fileMtimeMs) < 2000))

                // Videos indexed while ffprobe was failing have no duration (stored as 0); without it their
                // fingerprints were taken from the opening seconds and duplicate matching ignored length.
                const isVideoMissingDuration =
                  file.mediaType === "video" && !(cached?.duration && cached.duration > 0)

                // Videos scored on their poster alone (peak brightness was not stored yet) are scored
                // again on several frames
                const isVideoScoredOnPoster =
                  file.mediaType === "video" && cached?.quality?.peakBrightness === undefined

                // Cache hit: size AND mtime both match, thumbnail format is current, and exactHash + quality are computed
                if (
                  cached &&
                  cached.size === file.size &&
                  isMtimeMatch &&
                  !isOldThumb &&
                  !isVideoMissingDuration &&
                  !isVideoScoredOnPoster &&
                  Boolean(cached.exactHash) &&
                  Boolean(cached.quality)
                ) {
                  scannedCount++
                  sendProgressThrottled(file)
                  return
                }

                // Cache miss: extract metadata, run quality, and generate thumbnail
                const metaRes = await this.metadataService.extractMetadata(file)
                if (!metaRes.ok) {
                  console.warn("[scan] could not read", file.path, metaRes.error)
                  failedCount++
                  scannedCount++
                  sendProgressThrottled(file)
                  return
                }

                const meta = metaRes.data

                // Compute fast byte-to-byte content hash (exactHash)
                let exactHash: string | undefined = undefined
                const exactHashRes = await computeFastContentHash(file.path, file.size)
                if (exactHashRes.ok) {
                  exactHash = exactHashRes.data
                }

                let thumbnailPath: string | undefined = undefined
                let quality = undefined
                let hash = undefined

                if (file.mediaType === "video") {
                  // Video: generate lightweight 480p poster and derive perceptual hash from it in memory
                  const thumbRes = await this.thumbnailService.getOrCreateThumbnail(
                    file.path,
                    file.id,
                    file.mediaType,
                    meta.duration
                  )
                  if (thumbRes.ok) {
                    thumbnailPath = thumbRes.data
                  }

                  let videoFrames: FrameMetrics[] = []
                  try {
                    const analysisRes = await analyzeVideoFrames(
                      file.path,
                      file.id,
                      meta.duration
                    )
                    if (analysisRes.ok) {
                      hash = analysisRes.data.hash
                      videoFrames = analysisRes.data.frames
                    }
                  } catch (e) {
                    console.warn("[scan] video fingerprint failed:", file.path, e)
                  }

                  const qualityRes = await this.qualityService.analyzeItem(
                    file.path,
                    file.mediaType,
                    file.size,
                    file.name,
                    meta.width,
                    meta.height,
                    settings.quality,
                    thumbnailPath,
                    videoFrames
                  )
                  if (qualityRes.ok) {
                    quality = qualityRes.data.quality
                  }
                } else {
                  // Photo: Fast in-memory analysis (blur, darkness, screenshot, and 256-bit perceptual hash)
                  // Zero disk thumbnail writes to prevent storage bloat
                  const qualityRes = await this.qualityService.analyzeItem(
                    file.path,
                    file.mediaType,
                    file.size,
                    file.name,
                    meta.width,
                    meta.height,
                    settings.quality
                  )
                  if (qualityRes.ok) {
                    quality = qualityRes.data.quality
                    hash = qualityRes.data.hash
                  }
                }

                const item: MediaItem = {
                  id: file.id,
                  path: file.path,
                  name: file.name,
                  size: file.size,
                  extension: file.extension,
                  mediaType: file.mediaType,
                  width: meta.width,
                  height: meta.height,
                  duration: meta.duration ?? undefined,
                  exactHash,
                  dateAdded:
                    existingDbItemsMap.get(this.normalizePath(file.path))?.dateAdded ??
                    new Date().toISOString(),
                  dateOriginal: meta.dateOriginal ?? undefined,
                  dateInferred: meta.dateInferred ?? undefined,
                  dateFileSystem:
                    meta.dateFileSystem ?? new Date().toISOString(),
                  dateTarget: meta.dateTarget ?? new Date().toISOString(),
                  dateTargetSource: meta.dateTargetSource ?? "filesystem",
                  hash,
                  thumbnailPath,
                  dateModified: file.mtime,
                  quality,
                  isDuplicate: false,
                  isBestInDuplicateGroup: false,
                  // Preserve existing review state for changed files so user's decisions aren't reset
                  reviewState:
                    existingDbItemsMap.get(this.normalizePath(file.path))?.reviewState ??
                    "pending",
                  reviewedAt: existingDbItemsMap.get(this.normalizePath(file.path))?.reviewedAt,
                }

                if (!quality) {
                  console.warn("[scan] could not analyze", file.path)
                  failedCount++
                }
                processedItems.push(item)

                scannedCount++
                sendProgressThrottled(file)
              } catch (e) {
                console.warn("[scan] failed to process", file.path, e)
                failedCount++
                scannedCount++
                sendProgressThrottled(file)
              }
            }
          )

          // Yield to event loop between batches so IPC + window stay responsive
          await new Promise((r) => setImmediate(r))

          // Save batch to SQLite (buffered in chunks of 250 or on last batch) and stream new items to frontend
          if (processedItems.length > 0) {
            dbBuffer.push(...processedItems)
          }

          const isLastBatch = i + batchSize >= totalCount || this.isCancelled
          if (dbBuffer.length >= 250 || (isLastBatch && dbBuffer.length > 0)) {
            this.mediaRepository.upsertMany(dbBuffer)
            dbBuffer.length = 0
            // Yield after DB write to let IPC messages drain
            await new Promise((r) => setImmediate(r))
          }

          if (processedItems.length > 0 && this.isWindowAlive(window)) {
            window.webContents.send(IPC_CHANNELS.SCAN_PROGRESS, {
              scannedCount,
              totalCount,
              currentFile: batch[batch.length - 1]?.name,
              items: processedItems,
            })
          }
        }

        // Post-loop safety flush: ensure any leftover items in dbBuffer are persisted
        if (dbBuffer.length > 0) {
          this.mediaRepository.upsertMany(dbBuffer)
          dbBuffer.length = 0
        }
      }

      // 4. Prune files that were removed from disk or are now excluded since the last scan.
      //    Only runs on a full (non-cancelled) scan — a partial scan hasn't visited
      //    all paths yet, so we must not delete items that simply weren't reached.
      if (!this.isCancelled) {
        // A drive can go away after discovery, and an unmounted drive can leave an empty folder
        // behind, so each root has to still list something before anything under it is removed
        for (const root of rootPaths) {
          const entries = await fs.readdir(root).catch(() => null)
          const hasRows = [...existingDbItemsMap.keys()].some((key) => this.isAtOrBelow(key, root))
          if (!entries || (entries.length === 0 && hasRows)) unreadable.push(root)
        }
        unreadableRoots = rootPaths.filter((root) =>
          unreadable.some((u) => this.normalizePath(u) === this.normalizePath(root))
        )

        const deletedPaths: string[] = []
        for (const [normPath, existingItem] of existingDbItemsMap.entries()) {
          if (
            !discoveredPaths.has(normPath) &&
            !unreadable.some((u) => this.isAtOrBelow(normPath, u))
          ) {
            deletedPaths.push(existingItem.path)
          }
        }
        if (deletedPaths.length > 0) {
          this.mediaRepository.deleteMany(deletedPaths)
        }

        // Record lastScannedMtime timestamp and clear changed flag for fully scanned roots
        const scannedRoots = rootPaths.filter((root) => !unreadableRoots.includes(root))
        const currentSettings = this.settingsService.getSettings()
        const updatedRoots = currentSettings.folders.roots.map((r) => {
          if (scannedRoots.some((p) => this.normalizePath(p) === this.normalizePath(r.path))) {
            let mtime = Date.now()
            try {
              if (nodeFs.existsSync(r.path)) {
                mtime = nodeFs.statSync(r.path).mtimeMs
              }
            } catch {
              // fallback
            }
            return { ...r, lastScannedMtime: mtime }
          }
          return r
        })
        // Not through the service, which refuses to save while a library folder is missing
        this.settingsRepository.saveSettings({
          ...currentSettings,
          folders: { ...currentSettings.folders, roots: updatedRoots },
        })

        for (const root of scannedRoots) {
          const normRoot = this.normalizePath(root)
          this.changedFolders.delete(normRoot)
          this.folderChangeLogs.delete(normRoot)
          this.folderFileBaseline.delete(normRoot)
          this.folderNetChanges.delete(normRoot)
          this.mediaRepository.clearPendingChanges(root)
        }

        // Persist last indexed version
        try {
          const db = initDatabase()
          db.prepare(`
            INSERT INTO settings (key, value)
            VALUES ('last_indexed_version', ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value
          `).run(String(CURRENT_INDEX_VERSION))
        } catch {
          // Non-critical
        }
      }



      // 5. Signal scan completion to the frontend IMMEDIATELY so the UI unlocks.
      //    Post-scan analysis (duplicates + similarity) runs asynchronously after.
      this.isScanning = false

      if (this.isWindowAlive(window)) {
        window.webContents.send(IPC_CHANNELS.SCAN_COMPLETE, {
          failedCount,
          unreadableFolders: [...new Set(unreadable.map(toCanonicalPath))],
        })
      }

      // 6. Post-scan duplicate + similarity analysis runs in the background.
      //    Wrapped in setImmediate to yield the event loop so IPC messages drain first.
      const allEnabledRoots = settings.folders.roots
        .filter((r) => r.enabled)
        .map((r) => r.path)
      const foldersToAnalyze = allEnabledRoots.length > 0 ? allEnabledRoots : rootPaths

      this.activePostProcessingPromise = (async () => {
        try {
          const effectiveRadius =
            settings.quality.similarityRadius ??
            settings.quality.duplicateHashDistance ??
            DEFAULT_SIMILARITY_RADIUS

          await this.duplicateService.resolveDuplicatesInFolders(
            foldersToAnalyze,
            effectiveRadius
          )

          await this.similarityService.resolveSimilarityInFolders(foldersToAnalyze)

          // Asynchronously purge any legacy photo thumbnails and orphaned cache files to reclaim disk space
          purgeStalePhotoThumbnails(getThumbnailCacheDir()).catch(() => {})
          purgeOrphanedCacheFiles().catch(() => {})

          // Invalidate storage metrics cache so Settings displays fresh values
          storageService.invalidateCache()

          // Notify renderer that post-processing is done so it can re-fetch updated items
          if (this.isWindowAlive(window)) {
            window.webContents.send(IPC_CHANNELS.SCAN_POST_PROCESSING_COMPLETE)
          }

          // Trigger background AI indexing queue post-scan
          if (ENABLE_AI_FEATURES && !this.isCancelled) {
            this.aiIndexerService.startIndexing(window, () => this.isScanning).catch(() => {})
          }
        } catch (e) {
          console.warn("[scan] post-processing failed:", e)
          // Post-processing failed — items are still indexed,
          // duplicates/similarity just won't be resolved this cycle.
          if (this.isWindowAlive(window)) {
            window.webContents.send(IPC_CHANNELS.SCAN_POST_PROCESSING_COMPLETE)
          }
        } finally {
          this.activePostProcessingPromise = null
          if (!this.isScanning) {
            this.clearScanInProgress()
          }
        }
      })()

      return ok(undefined)
    } catch (e: unknown) {
      this.isScanning = false
      this.clearScanInProgress()
      // Attempt to notify the renderer even on an unexpected crash so the UI
      // doesn't get stuck in the 'scanning' state.
      if (this.isWindowAlive(window)) {
        window.webContents.send(IPC_CHANNELS.SCAN_COMPLETE)
      }
      return fail({
        code: "UNKNOWN",
        message: e instanceof Error ? e.message : "Scanning process crashed",
      })
    }
  }

  /**
   * Called when files have been deleted by Galleo itself (e.g., commit deletions).
   * Clears baseline and net change tracking for these paths so the internal watcher
   * and folder status checks do not report a recommended rescan for expected app deletions.
   */
  public async notifyFilesDeleted(
    deletedPaths: string[],
    window?: BrowserWindow
  ): Promise<void> {
    if (!deletedPaths || deletedPaths.length === 0) return

    const affectedNormRoots = new Set<string>()
    const affectedRootPaths = new Map<string, string>()

    const settings = this.settingsService.getSettings()
    const allRoots = settings.folders.roots.map((r) => ({
      path: r.path,
      normPath: this.normalizePath(r.path),
    }))

    for (const p of deletedPaths) {
      const normP = this.normalizePath(p)
      for (const rootObj of allRoots) {
        if (
          normP === rootObj.normPath ||
          normP.startsWith(rootObj.normPath + "/")
        ) {
          affectedNormRoots.add(rootObj.normPath)
          affectedRootPaths.set(rootObj.normPath, rootObj.path)

          const baselineMap = this.folderFileBaseline.get(rootObj.normPath)
          if (baselineMap) {
            baselineMap.delete(normP)
          }

          const netChangesMap = this.folderNetChanges.get(rootObj.normPath)
          if (netChangesMap) {
            netChangesMap.delete(normP)
            if (netChangesMap.size === 0) {
              this.changedFolders.delete(rootObj.normPath)
              this.folderChangeLogs.delete(rootObj.normPath)
            } else {
              const currentLog = this.folderChangeLogs.get(rootObj.normPath)
              if (currentLog) {
                const updatedLog = currentLog.filter(
                  (log) => this.normalizePath(log.path) !== normP
                )
                if (updatedLog.length > 0) {
                  this.folderChangeLogs.set(rootObj.normPath, updatedLog)
                } else {
                  this.folderChangeLogs.delete(rootObj.normPath)
                }
              }
            }
          }
        }
      }
    }

    for (const normRoot of affectedNormRoots) {
      const rootPath = affectedRootPaths.get(normRoot) || normRoot
      const netMap = this.folderNetChanges.get(normRoot)
      if (!netMap || netMap.size === 0) {
        this.changedFolders.delete(normRoot)
        this.folderChangeLogs.delete(normRoot)
        this.mediaRepository.clearPendingChanges(rootPath)
      }
    }

    if (affectedNormRoots.size > 0) {
      const currentSettings = this.settingsService.getSettings()
      const updatedRoots = currentSettings.folders.roots.map((r) => {
        const normR = this.normalizePath(r.path)
        if (affectedNormRoots.has(normR)) {
          let mtime = Date.now()
          try {
            if (nodeFs.existsSync(r.path)) {
              mtime = nodeFs.statSync(r.path).mtimeMs
            }
          } catch {
            // fallback
          }
          return { ...r, lastScannedMtime: mtime }
        }
        return r
      })

      this.settingsService.saveSettings({
        ...currentSettings,
        folders: { ...currentSettings.folders, roots: updatedRoots },
      })
    }

    if (affectedRootPaths.size > 0) {
      const rootPathsList = Array.from(affectedRootPaths.values())
      const counts = await this.countMediaFiles(rootPathsList)
      if (window && this.isWindowAlive(window)) {
        window.webContents.send(
          IPC_CHANNELS.SCAN_FOLDER_COUNTS_UPDATED,
          counts
        )
      }
    }

    storageService.invalidateCache()
  }

  /**
   * Fast readdir-only media file count per root folder.
   * Does NOT read metadata, generate thumbnails, or write to the DB.
   * Uses the same extension filter and exclude patterns as a full scan so the
   * count is directly comparable to the DB item count for isPartial derivation.
   * Runs concurrently across roots for minimal wall-clock time.
   */
  public async countMediaFiles(
    rootPaths: string[]
  ): Promise<FolderCountResult[]> {
    const settings = this.settingsService.getSettings()
    const extensions = new Set(
      settings.scanning.supportedExtensions.map((e) => e.toLowerCase())
    )
    const results = await Promise.all(
      rootPaths.map(async (root) => {
        const normRoot = this.normalizePath(root)
        const count = await this.countFilesInDir(root, extensions, settings.scanning)
        let needsRescan = this.changedFolders.has(normRoot)
        const changeLog = this.folderChangeLogs.get(normRoot) ?? []

        const rootConfig = settings.folders.roots.find(
          (r) => this.normalizePath(r.path) === normRoot
        )

        // 2-second timestamp buffer to prevent OS sub-second rounding false positives
        if (!needsRescan && rootConfig?.scanned && rootConfig?.lastScannedMtime) {
          try {
            if (nodeFs.existsSync(root)) {
              const currentMtime = nodeFs.statSync(root).mtimeMs
              if (currentMtime > rootConfig.lastScannedMtime + 2000) {
                needsRescan = true
              }
            }
          } catch {
            // ignore
          }
        }

        let rescanReason: string | undefined = undefined
        if (needsRescan) {
          if (changeLog.length > 0) {
            const added = changeLog.filter((e) => e.type === "added")
            const deleted = changeLog.filter((e) => e.type === "deleted")
            const modified = changeLog.filter((e) => e.type === "modified")

            const parts: string[] = []
            if (added.length > 0) {
              parts.push(`${added.length} file${added.length > 1 ? "s" : ""} added`)
            }
            if (deleted.length > 0) {
              parts.push(`${deleted.length} file${deleted.length > 1 ? "s" : ""} deleted`)
            }
            if (modified.length > 0) {
              parts.push(`${modified.length} file${modified.length > 1 ? "s" : ""} modified`)
            }
            rescanReason = parts.length > 0 ? parts.join(", ") : "Files changed on disk"
          } else {
            rescanReason = "Files changed on disk"
          }
        }

        return {
          path: root,
          count,
          needsRescan,
          rescanReason,
          changeLog: changeLog.length > 0 ? changeLog : undefined,
        }
      })
    )
    return results
  }

  /**
   * Iterative readdir traversal that counts the files a scan would index.
   * Files are only stat'ed when a size limit is set. Symlinks are skipped to match discoverFiles.
   */
  private async countFilesInDir(
    dir: string,
    extensions: Set<string>,
    scanning: AppSettings["scanning"]
  ): Promise<number> {
    const stack = [{ dir, depth: 0 }]
    let count = 0
    const isExcluded = createExcludeMatcher(scanning.excludePatterns)
    const hasSizeLimit = scanning.minFileSize > 0 || scanning.maxFileSize > 0
    while (stack.length > 0) {
      const current = stack.pop()!
      try {
        const entries = await fs.readdir(current.dir, { withFileTypes: true })
        const candidates: string[] = []
        for (const entry of entries) {
          const fullPath = path.join(current.dir, entry.name)
          if (isExcluded(fullPath, dir) || entry.isSymbolicLink()) continue
          if (entry.isDirectory()) {
            if (isWithinDepth(current.depth + 1, scanning)) {
              stack.push({ dir: fullPath, depth: current.depth + 1 })
            }
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).substring(1).toLowerCase()
            if (extensions.has(ext)) candidates.push(fullPath)
          }
        }
        if (!hasSizeLimit) {
          count += candidates.length
          continue
        }
        for (let i = 0; i < candidates.length; i += 50) {
          const stats = await Promise.all(
            candidates.slice(i, i + 50).map((p) => fs.stat(p).catch(() => null))
          )
          count += stats.filter((s) => s && isSizeInRange(s.size, scanning)).length
        }
      } catch {
        // Skip inaccessible directories gracefully
      }
    }
    return count
  }

  /**
   * Runs up to `concurrency` async tasks at once over an array of items.
   * Yields to the event loop between each item so IPC and window rendering stay responsive.
   */
  private async processWithConcurrency<T>(
    items: T[],
    concurrency: number,
    fn: (item: T) => Promise<void>
  ): Promise<void> {
    let idx = 0
    let processed = 0
    const worker = async () => {
      while (idx < items.length) {
        const item = items[idx++]
        await fn(item)
        processed++
        // Yield to the event loop periodically (every 25 items) to avoid per-file timer overhead
        if (processed % 25 === 0) {
          await new Promise((r) => setImmediate(r))
        }
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(concurrency, items.length) }, worker)
    )
  }

  /**
   * Helper to recursively traverse directories and discover media files.
   * Uses an iterative stack approach to avoid Call Stack Overflow errors.
   * fs.stat calls within each directory are parallelized via Promise.all.
   */
  private async discoverFiles(
    startDir: string,
    extensions: Set<string>,
    scanning: AppSettings["scanning"],
    outList: ScanFileData[],
    unreadable: string[]
  ): Promise<void> {
    const stack = [{ dir: startDir, depth: 0 }]
    let dirCount = 0
    const isExcluded = createExcludeMatcher(scanning.excludePatterns)

    while (stack.length > 0) {
      if (this.isCancelled) break
      const { dir: currentDir, depth } = stack.pop()!

      dirCount++
      if (dirCount % 50 === 0) {
        await new Promise((r) => setImmediate(r))
      }

      try {
        const entries = await fs.readdir(currentDir, { withFileTypes: true })

        // Separate into directories (push to stack) and candidate files (stat in parallel)
        const candidateFiles: {
          entry: { name: string }
          fullPath: string
          normalizedPath: string
          ext: string
        }[] = []

        for (const entry of entries) {
          if (this.isCancelled) break

          const fullPath = path.join(currentDir, entry.name)
          const normalizedPath = toCanonicalPath(fullPath)

          // Check if excluded by simple match
          if (isExcluded(normalizedPath, startDir)) {
            continue
          }

          if (entry.isSymbolicLink()) {
            continue
          }

          if (entry.isDirectory()) {
            if (isWithinDepth(depth + 1, scanning)) stack.push({ dir: fullPath, depth: depth + 1 })
          } else if (entry.isFile()) {
            const ext = path.extname(entry.name).substring(1).toLowerCase()
            if (extensions.has(ext)) {
              candidateFiles.push({ entry, fullPath, normalizedPath, ext })
            }
          }
        }

        // Stat candidate files in chunks of 50 to avoid libuv thread pool queueing
        if (candidateFiles.length > 0) {
          const STAT_CHUNK_SIZE = 50
          for (let c = 0; c < candidateFiles.length; c += STAT_CHUNK_SIZE) {
            const chunk = candidateFiles.slice(c, c + STAT_CHUNK_SIZE)
            const statResults = await Promise.all(
              chunk.map(({ fullPath }) =>
                fs.stat(fullPath).catch(async (e: NodeJS.ErrnoException) => {
                  // "Does not exist" is only believable while its folder can still be listed
                  if (e.code !== "ENOENT") unreadable.push(fullPath)
                  else await fs.readdir(currentDir).catch(() => unreadable.push(currentDir))
                  return null
                })
              )
            )

            for (let i = 0; i < chunk.length; i++) {
              const stats = statResults[i]
              if (!stats || !isSizeInRange(stats.size, scanning)) continue
              const { entry, normalizedPath, ext } = chunk[i]
              const fileId = mediaIdForPath(normalizedPath)
              const isVideo = ["mp4", "mov", "avi", "mkv", "webm"].includes(ext)
              outList.push({
                id: fileId,
                path: normalizedPath,
                name: entry.name,
                size: stats.size,
                mtime: stats.mtime.toISOString(),
                birthtime: stats.birthtime.toISOString(),
                extension: ext,
                mediaType: isVideo ? "video" : "photo",
              })
            }
          }
        }
      } catch (e) {
        // Also when it is "gone": its parent listed it a moment ago, or it is a root on a missing drive
        unreadable.push(currentDir)
        console.warn("[scan] skipped folder:", currentDir, e)
      }
    }
  }
}
