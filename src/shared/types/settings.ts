export interface RootFolder {
  path: string
  enabled: boolean
  label?: string
  scanned?: boolean
  lastScannedMtime?: number
}

export type DuplicateStrategy =
  | "keep_oldest"
  | "keep_newest"
  | "keep_most_grouped"
  | "keep_shortest_path"
  | "keep_preferred_folder"
  | "delete_preferred_folder"
  | "folder_rules"

export interface AppSettings {
  folders: {
    roots: RootFolder[]
    destination: string
    destinationMode: "custom" | "in-place"
    trashMode: "recycle-bin" | "app-trash" | "permanent"
    appTrashPath?: string
  }
  scanning: {
    includeSubfolders: boolean
    maxDepth: number // folders below a library root, 0 means unlimited
    excludePatterns: string[]
    /** Default patterns the user removed, so they are not merged back in */
    removedDefaultPatterns?: string[]
    minFileSize: number // bytes
    maxFileSize: number // bytes, 0 means unlimited
    supportedExtensions: string[]
  }
  quality: {
    blurThreshold: number // 0-100 (below = blurry)
    darknessThreshold: number // 0-255 (below = dark)
    duplicateHashDistance: number // Hamming distance for duplicate grouping (default: 18)
    similarityRadius: number // Perceptual distance for visual similarity in Browse & duplicate grouping (default: 18)
    screenshotDetection: boolean
    minResolution: number // width * height, below = flagged as low res
  }
  organization: {
    folderPattern: string // e.g. "YYYY/MM/", "YYYY-MM-DD/", "YYYY/MM - MonthName/"
    conflictResolution: "rename" | "skip" | "overwrite"
    preserveOriginals: boolean // Copy instead of move
    duplicateStrategy: DuplicateStrategy // Which copy to keep when auto-cleaning exact duplicates
    preferredFolderPath?: string // Target folder for keep_preferred_folder / delete_preferred_folder strategies
    preferredFolderPaths?: string[] // Target folders array for multi-select folder strategies
    preferredKeepFolderPaths?: string[] // Folders where photos are preferred to be KEPT
    preferredDeleteFolderPaths?: string[] // Folders where photos are preferred to be DELETED
  }
  ui: {
    theme: "dark" | "light" | "system"
    fontSize?: "sm" | "md" | "lg" | "xl"
    gridColumns: number
    thumbnailSize: "sm" | "md" | "lg"
    confirmBeforeDelete: boolean
    defaultView: "grid" | "list" | "timeline"
    reviewOrder: "similarity" | "worst-first" | "oldest-first" | "newest-first" | "random"
  }
  performance: {
    scanBatchSize: number
    maxConcurrentOps: number
    aiEmbeddingConcurrency: number
  }
}
