import fs from "fs"
import os from "os"
import path from "path"
import type { MediaItem } from "../../shared/types/media"

/** A throwaway folder for one test file. */
export function makeTempDir(): string {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "galleo-test-")))
}

export function writeFile(filePath: string, content: string | Buffer): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
  return filePath.replace(/\\/g, "/")
}

export function mediaItem(id: string, filePath: string, extra: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    path: filePath,
    name: filePath.split(/[\\/]/).pop()!,
    size: 10,
    extension: "jpg",
    mediaType: "photo",
    dateAdded: "2024-03-05T00:00:00.000Z",
    dateFileSystem: "2024-03-05T00:00:00.000Z",
    dateTarget: "2024-03-05T12:00:00.000Z",
    dateTargetSource: "filesystem",
    isDuplicate: false,
    isBestInDuplicateGroup: false,
    reviewState: "pending",
    ...extra,
  }
}
