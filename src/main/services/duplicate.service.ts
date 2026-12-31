import { MediaRepository } from "../repositories/media.repository"
import { pathKey, toCanonicalPath } from "../../shared/paths"
import { findDuplicatesOffThread } from "../infrastructure/duplicate-runner"
import { computeFullContentHash, FULL_HASH_THRESHOLD } from "../infrastructure/file-hasher"
import { type Result, ok, fail } from "../../shared/types/results"
import type { MediaItem } from "../../shared/types/media"

export class DuplicateService {
  private repository = new MediaRepository()

  /**
   * Scans a list of items for duplicates, updates their DB states, and returns the list of groups.
   */
  public async resolveDuplicatesInFolder(
    folderPath: string,
    maxDistance: number
  ): Promise<Result<MediaItem[]>> {
    return this.resolveDuplicatesInFolders([folderPath], maxDistance)
  }

  /**
   * Cross-root duplicate resolution: loads items from all provided root paths
   * in a single combined pass so duplicates that span multiple registered root
   * folders are correctly detected.
   */
  public async resolveDuplicatesInFolders(
    folderPaths: string[],
    maxDistance: number
  ): Promise<Result<MediaItem[]>> {
    try {
      // Load all items from all roots combined, one per file: until the path migration has run a
      // file can have two rows, and it must never be offered as a duplicate of itself
      const files = new Map<string, MediaItem>()
      const twins: MediaItem[] = []
      const seen = new Set<string>()
      for (const folderPath of folderPaths) {
        for (const item of this.repository.getByFolderPath(folderPath)) {
          if (seen.has(item.id)) continue
          seen.add(item.id)
          const key = process.platform === "linux" ? toCanonicalPath(item.path) : pathKey(item.path)
          const other = files.get(key)
          if (!other) {
            files.set(key, item)
          } else if (item.path === toCanonicalPath(item.path)) {
            twins.push(other)
            files.set(key, item)
          } else {
            twins.push(item)
          }
        }
      }
      const flagged = twins.filter((t) => t.isDuplicate || t.duplicateGroupId)
      if (flagged.length > 0) {
        this.repository.upsertMany(
          flagged.map((t) => ({
            ...t,
            duplicateGroupId: undefined,
            isDuplicate: false,
            isBestInDuplicateGroup: false,
          }))
        )
      }
      const items = Array.from(files.values())
      return await this.resolveDuplicatesForItems(items, maxDistance)
    } catch (e: unknown) {
      const err = e as { message?: string }
      return fail({
        code: "UNKNOWN",
        message: err.message || "Duplicate resolution failed",
      })
    }
  }

  /**
   * The exact hash of a large file only samples it, and exact copies can be removed in one click.
   * Reads every colliding large file in full so only identical files count as exact copies.
   */
  private async confirmLargeExactMatches(items: MediaItem[]): Promise<void> {
    const candidates = new Map<string, MediaItem[]>()
    for (const item of items) {
      if (!item.exactHash || item.size <= FULL_HASH_THRESHOLD) continue
      const group = candidates.get(item.exactHash)
      if (group) group.push(item)
      else candidates.set(item.exactHash, [item])
    }

    const updates: { id: string; fullHash: string }[] = []
    for (const group of candidates.values()) {
      if (group.length < 2) continue
      for (const item of group) {
        if (item.fullHash && !item.fullHash.startsWith("unverified:")) continue
        try {
          item.fullHash = await computeFullContentHash(item.path)
        } catch (e) {
          console.warn("Could not confirm duplicate candidate:", item.path, e)
          item.fullHash = `unverified:${item.id}`
        }
        updates.push({ id: item.id, fullHash: item.fullHash })
      }
    }
    if (updates.length > 0) this.repository.setFullHashes(updates)
  }

  /**
   * Resolves duplicates for an explicit array of MediaItems using multi-tier
   * exact content hashing + multi-frame perceptual hashing + duration guarding.
   */
  public async resolveDuplicatesForItems(
    items: MediaItem[],
    maxDistance: number
  ): Promise<Result<MediaItem[]>> {
    try {
      await this.confirmLargeExactMatches(items)

      // Find and group duplicate media (exact byte matches + multi-frame pHash)
      const groups = await findDuplicatesOffThread(items, maxDistance)

      // Map groups by item ID
      const groupMap = new Map<string, MediaItem>()
      for (const group of groups) {
        for (const dupItem of group.items) {
          groupMap.set(dupItem.id, dupItem)
        }
      }

      // Build updated items map
      const originalMap = new Map(items.map((i) => [i.id, i]))
      const itemsToUpdate: MediaItem[] = []

      const allFinalItems: MediaItem[] = []
      for (const item of items) {
        const dupItem = groupMap.get(item.id)
        const finalItem: MediaItem = dupItem
          ? dupItem
          : {
              ...item,
              duplicateGroupId: undefined,
              isDuplicate: false,
              isBestInDuplicateGroup: false,
            }

        allFinalItems.push(finalItem)

        const orig = originalMap.get(item.id)
        if (
          !orig ||
          orig.isDuplicate !== finalItem.isDuplicate ||
          orig.duplicateGroupId !== finalItem.duplicateGroupId ||
          orig.isBestInDuplicateGroup !== finalItem.isBestInDuplicateGroup
        ) {
          itemsToUpdate.push(finalItem)
        }
      }

      if (itemsToUpdate.length > 0) {
        this.repository.upsertMany(itemsToUpdate)
      }

      return ok(allFinalItems)
    } catch (e: unknown) {
      const err = e as { message?: string }
      return fail({
        code: "UNKNOWN",
        message: err.message || "Duplicate resolution failed",
      })
    }
  }
}
