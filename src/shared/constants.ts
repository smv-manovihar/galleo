import type { AppSettings } from "./types/settings"

/**
 * Feature Flags
 * Set ENABLE_AI_FEATURES to true to enable Visual AI Search & ONNX Model indexing.
 * Default is false while AI model execution is unstable/under development.
 */
export const ENABLE_AI_FEATURES = false

/** Current index version expected by the app */
export const CURRENT_INDEX_VERSION = 5

/**
 * Developer Testing Flag
 * Set to true to always show the Library Index Compatibility Alert Dialog in development.
 */
export const FORCE_SHOW_COMPATIBILITY_DIALOG = false


export const SUPPORTED_PHOTO_EXTENSIONS = [
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "heic",
  "bmp",
  "tiff",
] as const

export const SUPPORTED_VIDEO_EXTENSIONS = [
  "mp4",
  "mov",
  "avi",
  "mkv",
  "webm",
] as const

export const ALL_SUPPORTED_EXTENSIONS = [
  ...SUPPORTED_PHOTO_EXTENSIONS,
  ...SUPPORTED_VIDEO_EXTENSIONS,
] as const

/** Canonical thumbnail version file suffixes */
export const IMAGE_THUMB_SUFFIX = "_v3.webp"
export const VIDEO_THUMB_SUFFIX = "_v2.webp"

export const DEFAULT_EXCLUDE_PATTERNS = [
  "node_modules",
  "**/node_modules/**",
  ".git",
  "**/.git/**",
  "$RECYCLE.BIN",
  "**/$RECYCLE.BIN/**",
  "System Volume Information",
  "__pycache__",
  ".venv",
  "venv",
  "env",
  ".env",
  "*.egg-info",
  "build",
  "dist",
  ".pytest_cache",
  ".tox",
  ".mypy_cache",
  ".npm",
  ".yarn",
  "bower_components",
  ".svn",
  ".hg",
  ".vscode",
  ".idea",
  ".eclipse",
  "*.iml",
  "target",
  "out",
  ".gradle",
  ".mvn",
  "bin",
  "obj",
  ".DS_Store",
  "Thumbs.db",
  ".thumbnails",
  "desktop.ini",
  "*.log",
  "*.tmp",
  "*.cache",
  "logs",
  "temp",
  "tmp",
]

/** Rows per IPC message when the renderer loads the library */
export const MEDIA_PAGE_SIZE = 2000

/** Oldest undo entries beyond this are dropped; decisions themselves are never dropped */
export const MAX_UNDO_ENTRIES = 5000

export const DEFAULT_SIMILARITY_RADIUS = 18
export const MIN_SIMILARITY_RADIUS = 8
export const MAX_SIMILARITY_RADIUS = 40
export const SIMILARITY_RADIUS_STEP = 4

export const DEFAULT_SETTINGS: AppSettings = {
  folders: {
    roots: [],
    destination: "",
    destinationMode: "in-place",
    trashMode: "recycle-bin",
  },
  scanning: {
    includeSubfolders: true,
    maxDepth: 0, // unlimited
    excludePatterns: [...DEFAULT_EXCLUDE_PATTERNS],
    minFileSize: 0, // no minimum
    maxFileSize: 0, // unlimited
    supportedExtensions: [...ALL_SUPPORTED_EXTENSIONS],
  },
  quality: {
    blurThreshold: 30, // Below 30 is considered blurry
    darknessThreshold: 40, // Average brightness below 40 is considered dark
    duplicateHashDistance: DEFAULT_SIMILARITY_RADIUS, // Hamming distance threshold (aligned with visual similarity)
    similarityRadius: DEFAULT_SIMILARITY_RADIUS, // Default visual similarity search radius
    screenshotDetection: true,
    minResolution: 300 * 300, // below 90,000 pixels is considered small
  },
  organization: {
    folderPattern: "YYYY/",
    conflictResolution: "rename",
    preserveOriginals: false,
    duplicateStrategy: "keep_most_grouped",
  },
  ui: {
    theme: "system",
    fontSize: "md",
    gridColumns: 4,
    thumbnailSize: "md",
    confirmBeforeDelete: true,
    defaultView: "grid",
    reviewOrder: "similarity",
  },
  performance: {
    scanBatchSize: 50,
    maxConcurrentOps: 4,
    aiEmbeddingConcurrency: 1,
  },
}

