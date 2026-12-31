import type { AppSettings } from "./settings"
import type { MediaItem } from "./media"
import type { SessionCheckpoint } from "./session"
import type { Result } from "./results"

export const IPC_CHANNELS = {
  SETTINGS_GET: "settings:get",
  SETTINGS_SAVE: "settings:save",
  FOLDERS_SELECT: "folders:select",
  SCAN_START: "scan:start",
  SCAN_CANCEL: "scan:cancel",
  SCAN_GET_STATUS: "scan:get-status",
  SCAN_COUNT_FOLDERS: "scan:count-folders",
  SCAN_FOLDER_COUNTS_UPDATED: "scan:folder-counts-updated",
  SCAN_PROGRESS: "scan:progress", // Main -> Renderer event
  SCAN_COMPLETE: "scan:complete", // Main -> Renderer event
  SCAN_POST_PROCESSING_COMPLETE: "scan:post-processing-complete", // Main -> Renderer event (duplicates + similarity done)
  SCAN_INTERRUPTED_CHECK: "scan:interrupted-check",
  SCAN_CHECK_COMPATIBILITY: "scan:check-compatibility",
  MEDIA_GET_IDS: "media:get-ids",
  MEDIA_GET_BY_IDS: "media:get-by-ids",
  MEDIA_GET_FOLDERS: "media:get-folders",
  MEDIA_UPDATE_REVIEWS: "media:update-reviews",
  MEDIA_UPDATE_ORIENTATION: "media:update-orientation",
  SESSION_GET_CHECKPOINT: "session:get-checkpoint",
  SESSION_SAVE_CHECKPOINT: "session:save-checkpoint",
  SESSION_CLEAR: "session:clear",
  ORGANIZE_PREVIEW: "organize:preview",
  ORGANIZE_EXECUTE: "organize:execute",
  ORGANIZE_PROGRESS: "organize:progress", // Main -> Renderer event
  FILE_OPEN: "file:open",
  FILE_SHOW: "file:show",
  MEDIA_TRASH: "media:trash",
  MEDIA_TRASH_PROGRESS: "media:trash-progress",
  MEDIA_TRASH_COMPLETE: "media:trash-complete",
  MEDIA_GET_TRASH_STATUS: "media:get-trash-status",
  APP_RESET: "app:reset",
  APP_STORAGE_USAGE: "app:storage-usage",
  MEDIA_CLEAR_INDEX: "media:clear-index",
  APP_CHECK_UPDATE: "app:check-update",
  APP_DOWNLOAD_UPDATE: "app:download-update",
  APP_DOWNLOAD_UPDATE_PROGRESS: "app:download-update-progress",
  APP_CANCEL_DOWNLOAD: "app:cancel-download",
  APP_INSTALL_UPDATE: "app:install-update",
  APP_DELETE_INSTALLER: "app:delete-installer",
  APP_GET_INSTALLER_INFO: "app:get-installer-info",
  URL_OPEN: "url:open",
  SEARCH_SEMANTIC: "search:semantic",
  SEARCH_FIND_SIMILAR: "search:find-similar",
  AI_MODEL_STATUS: "ai:model-status",
  AI_DOWNLOAD_MODEL: "ai:download-model",
  AI_DOWNLOAD_PROGRESS: "ai:download-progress",
  AI_PURGE_CACHE: "ai:purge-cache",
  AI_INDEXING_PROGRESS: "ai:indexing-progress",
  AI_START_INDEXING: "ai:start-indexing",
} as const

export interface DownloadedInstallerInfo {
  path: string
  filename: string
  sizeBytes: number
  version?: string
  isCurrentVersion?: boolean
}

export interface UpdateCheckResult {
  updateAvailable: boolean
  currentVersion: string
  latestVersion: string
  releaseUrl: string
  downloadUrl: string
  releaseNotes?: string
  releaseDate?: string
}

export interface ScanCompletePayload {
  failedCount: number
  /** Folders and files that could not be read; their rows were left in the library */
  unreadableFolders: string[]
}

export interface ScanProgressPayload {
  scannedCount: number
  totalCount: number
  currentFile?: string
  items: MediaItem[]
}

export interface OrganizeProgressPayload {
  processedCount: number
  totalCount: number
  currentFile: string
  success: boolean
  /** Left where it was because a file already exists at the target */
  skipped?: boolean
  error?: string
}

export interface TrashProgressPayload {
  processedCount: number
  totalCount: number
  currentPath?: string
}

export interface TrashStatusPayload {
  isTrashing: boolean
  progress: TrashProgressPayload | null
}

export interface TrashResultPayload {
  successfulPaths: string[]
  failures: { path: string; reason: string }[]
}

export interface TrashCompletePayload {
  successCount: number
  failedPaths: string[] | null
}

export interface OrganizePreviewItem {
  mediaId: string
  sourcePath: string
  targetPath: string
  relativePath: string
  conflict: boolean
  conflictReason?: "already_exists" | "duplicate_target" | "duplicate_source"
  dateTarget?: string
  dateTargetSource?: "exif" | "filename" | "filesystem" | "inferred"
  size?: number
  mediaType?: "photo" | "video"
  thumbnailPath?: string
}

import type { SearchQuery, SearchResultItem } from "../../main/services/search-engine.service"

export interface AIIndexingProgressPayload {
  isIndexing: boolean
  processedCount: number
  totalCount: number
  currentFile?: string
  error?: string
  failedCount?: number
}

export interface FileChangeEvent {
  timestamp: number
  type: "added" | "deleted" | "modified"
  path: string
  filename: string
}

export interface FolderCountResult {
  path: string
  count: number
  needsRescan?: boolean
  rescanReason?: string
  changeLog?: FileChangeEvent[]
}

export type LibraryIssueType = "interrupted" | "version_mismatch" | "missing_data"

export interface LibraryCompatibilityStatus {
  isCompatible: boolean
  needsForceRescan: boolean
  issueType: LibraryIssueType | null
  reasons: string[]
  wasScanInterrupted: boolean
  currentIndexVersion: number
  lastIndexedVersion: number | null
  missingColumns: string[]
  itemsWithMissingDataCount: number
  totalItemsCount: number
}



export interface LibraryFolderItem {
  path: string
  name: string
  parentPath?: string
  rootPath: string
  depth: number
  itemCount: number
  isRoot: boolean
}

export interface AppStorageUsage {
  databaseBytes: number
  thumbnailBytes: number
  thumbnailCount: number
  totalBytes: number
}

export interface GalleoAPI {
  getSettings: () => Promise<AppSettings>
  saveSettings: (settings: AppSettings) => Promise<Result<void>>
  selectFolder: () => Promise<string | null>
  startScan: (
    rootPaths: string[],
    forceRescan?: boolean
  ) => Promise<Result<void>>
  cancelScan: () => Promise<void>
  /** Fast readdir-only count of media files per root - no metadata, no thumbnails. */
  countFolders: (rootPaths: string[]) => Promise<FolderCountResult[]>
  checkLibraryCompatibility: () => Promise<LibraryCompatibilityStatus>
  onScanProgress: (
    callback: (payload: ScanProgressPayload) => void
  ) => () => void
  onScanComplete: (callback: (payload?: ScanCompletePayload) => void) => () => void
  onScanPostProcessingComplete: (callback: () => void) => () => void
  onFolderCountsUpdated: (
    callback: (counts: FolderCountResult[]) => void
  ) => () => void
  checkScanInterrupted: () => Promise<boolean>
  getScanStatus: () => Promise<boolean>
  /** Ids of the whole library, newest first; the rows are then fetched in pages */
  getMediaIds: () => Promise<string[]>
  getMediaByIds: (ids: string[]) => Promise<MediaItem[]>
  getLibraryFolders: () => Promise<LibraryFolderItem[]>
  updateReviews: (
    sessionId: string,
    updates: {
      mediaId: string
      state: "keep" | "delete" | "skipped" | "pending"
    }[]
  ) => Promise<Result<void>>
  updateMediaOrientation: (
    idOrPath: string,
    orientation: number
  ) => Promise<Result<void>>
  getSessionCheckpoint: (
    folderPath: string
  ) => Promise<SessionCheckpoint | null>
  saveSessionCheckpoint: (
    checkpoint: SessionCheckpoint
  ) => Promise<Result<void>>
  clearSession: (folderPath: string) => Promise<Result<void>>
  previewOrganization: (
    folderPath: string | string[],
    destination: string,
    pattern: string
  ) => Promise<Result<OrganizePreviewItem[]>>
  executeOrganization: (
    previewItems: OrganizePreviewItem[],
    preserveOriginals: boolean
  ) => Promise<Result<void>>
  onOrganizeProgress: (
    callback: (payload: OrganizeProgressPayload) => void
  ) => () => void
  onTrashProgress: (
    callback: (payload: TrashProgressPayload) => void
  ) => () => void
  onTrashComplete: (
    callback: (payload: TrashCompletePayload) => void
  ) => () => void
  getTrashStatus: () => Promise<TrashStatusPayload>
  openFile: (path: string) => Promise<Result<void>>
  showFile: (path: string) => Promise<Result<void>>
  trashFiles: (paths: string[]) => Promise<Result<TrashResultPayload>>
  resetApp: (options: {
    settings?: boolean
    database?: boolean
    cache?: boolean
    sessions?: boolean
  }) => Promise<Result<void>>
  getStorageUsage: (force?: boolean) => Promise<AppStorageUsage>
  clearFolderIndex: (folderPath: string) => Promise<Result<void>>
  checkForUpdates: (force?: boolean) => Promise<Result<UpdateCheckResult>>
  downloadUpdate: () => Promise<Result<string>>
  cancelUpdateDownload: () => Promise<void>
  installUpdate: () => Promise<Result<void>>
  deleteDownloadedInstaller: () => Promise<Result<void>>
  getDownloadedInstallerInfo: () => Promise<
    Result<DownloadedInstallerInfo | null>
  >
  onUpdateDownloadProgress: (
    callback: (progress: number) => void
  ) => () => void
  openExternal: (url: string) => Promise<Result<void>>

  // AI Visual Search APIs
  search: {
    query: (params: SearchQuery) => Promise<SearchResultItem[]>
    findSimilar: (
      mediaId: string,
      limit?: number
    ) => Promise<SearchResultItem[]>
  }
  ai: {
    getStatus: () => Promise<{
      isDownloaded: boolean
      stats: { mediaEmbeddingCount: number; videoFrameEmbeddingCount: number }
    }>
    downloadModel: () => Promise<Result<void>>
    onDownloadProgress: (callback: (progress: number) => void) => () => void
    onIndexingProgress: (
      callback: (payload: AIIndexingProgressPayload) => void
    ) => () => void
    purgeCache: (options?: { deleteModel?: boolean }) => Promise<Result<void>>
    startIndexing: () => Promise<Result<void>>
  }
}

// Global declaration to typed window
declare global {
  interface Window {
    api: GalleoAPI
  }
}
