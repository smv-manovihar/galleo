import type { MediaItem } from "../../shared/types/media"
import type { AppSettings } from "../../shared/types/settings"
import { getSimilaritySortedItems } from "./similarity"

// Fixed for one app run, so "random" does not reshuffle on every render
const SHUFFLE_SEED = Math.random().toString(36).slice(2)

function shuffleRank(id: string): number {
  let hash = 2166136261
  for (const char of SHUFFLE_SEED + id) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  }
  return hash >>> 0
}

/** The order in which culling presents items. */
export function orderForReview(
  items: MediaItem[],
  order: AppSettings["ui"]["reviewOrder"]
): MediaItem[] {
  switch (order) {
    case "worst-first":
      return [...items].sort(
        (a, b) => (a.quality?.compositeScore ?? 101) - (b.quality?.compositeScore ?? 101)
      )
    case "oldest-first":
      return [...items].sort((a, b) => a.dateTarget.localeCompare(b.dateTarget))
    case "newest-first":
      return [...items].sort((a, b) => b.dateTarget.localeCompare(a.dateTarget))
    case "random":
      return [...items].sort((a, b) => shuffleRank(a.id) - shuffleRank(b.id))
    default:
      return getSimilaritySortedItems(items)
  }
}
