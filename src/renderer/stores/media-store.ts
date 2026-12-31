import { create } from "zustand"
import { toast } from "sonner"
import type { UseBoundStore, StoreApi } from "zustand"
import type { MediaItem } from "../../shared/types/media"
import { useSettingsStore } from "./settings-store"
import { useSessionStore } from "./session-store"
import { useScanStore } from "./scan-store"
import { useUIStore } from "./ui-store"
import {
  findSimilarPerceptual,
  getSimilaritySortedItems,
  DEFAULT_SIMILARITY_RADIUS,
} from "../lib/similarity"
import { parseSearchQuery, matchesSearch } from "../lib/media-search"
import { MEDIA_PAGE_SIZE } from "../../shared/constants"

export interface CachedDashboardMetrics {
  totalFiles: number
  photoCount: number
  videoCount: number
  totalSize: number
  keptCount: number
  trashCount: number
  pendingCount: number
  reviewedCount: number
  reviewProgress: number
  blurryItems: MediaItem[]
  darkItems: MediaItem[]
  duplicateItems: MediaItem[]
  screenshotItems: MediaItem[]
  smallItems: MediaItem[]
  duplicateGroupsCount: number
  duplicateSavedBytes: number
  blurrySavedBytes: number
  totalWastedBytes: number
}

export interface FilterAndSortOptions {
  activeRootPath: string | null
  searchQuery: string
  similarTargetItem?: MediaItem | null
  similarRadius?: number
  filterType: "all" | "photo" | "video"
  filterReviewState: "all" | "pending" | "kept" | "trash"
  filterQuality:
    | "all"
    | "blurry"
    | "dark"
    | "duplicates"
    | "screenshots"
    | "small"
  sortBy:
    | "date-desc"
    | "date-asc"
    | "score-desc"
    | "score-asc"
    | "size-desc"
    | "size-asc"
    | "similarity"
  decisions: Record<string, "keep" | "delete" | "skipped">
}

/** Pure single-pass filter + sort pipeline shared by the store and UI. */
export function filterAndSortItems(
  items: MediaItem[],
  opts: FilterAndSortOptions
): MediaItem[] {
  const {
    activeRootPath,
    searchQuery,
    similarTargetItem,
    similarRadius = DEFAULT_SIMILARITY_RADIUS,
    filterType,
    filterReviewState,
    filterQuality,
    sortBy,
    decisions,
  } = opts

  const baseItems = similarTargetItem
    ? findSimilarPerceptual(similarTargetItem, items, similarRadius)
    : items

  const normRoot =
    activeRootPath && activeRootPath !== "all"
      ? activeRootPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "")
      : null
  const normRootSlash = normRoot ? normRoot + "/" : null
  const searchTerms = parseSearchQuery(searchQuery)

  // Precompute normalized paths once per item when the root-path filter is active
  // to avoid allocating new strings on every item in every filter pass.
  let normPaths: string[] | null = null
  if (normRoot) {
    normPaths = new Array(baseItems.length)
    for (let i = 0; i < baseItems.length; i++) {
      normPaths[i] = baseItems[i].path.replace(/\\/g, "/").toLowerCase()
    }
  }

  const result = baseItems.filter((item, idx) => {
    // 0. Active Root Path Filter
    if (normRoot && normRootSlash && normPaths) {
      const itemNorm = normPaths[idx]
      if (itemNorm !== normRoot && !itemNorm.startsWith(normRootSlash)) {
        return false
      }
    }

    // 1. Search: every term must match the name, folders, date or a named property
    if (
      searchTerms.length > 0 &&
      !matchesSearch(item, searchTerms, decisions[item.id] || item.reviewState)
    ) {
      return false
    }

    // 2. Type Filter (photo / video)
    if (filterType !== "all" && item.mediaType !== filterType) {
      return false
    }

    // 3. Review State Filter
    if (filterReviewState !== "all") {
      const state: string = decisions[item.id] || item.reviewState || "pending"
      if (filterReviewState === "pending" && state !== "pending" && state !== "skipped") {
        return false
      }
      if (filterReviewState === "kept" && state !== "keep") return false
      if (filterReviewState === "trash" && state !== "delete") return false
    }

    // 4. Quality Metrics Filter
    if (filterQuality !== "all") {
      if (filterQuality === "blurry" && item.quality?.isBlurry !== true) return false
      if (filterQuality === "dark" && item.quality?.isDark !== true) return false
      if (filterQuality === "screenshots" && item.quality?.isScreenshot !== true) return false
      if (filterQuality === "small" && item.quality?.isSmall !== true) return false
      if (filterQuality === "duplicates" && item.isDuplicate !== true) return false
    }

    return true
  })

  // When similarTargetItem is active, preserve similarity ranking (closest visual matches first) unless user explicitly chose a non-default sort
  if (similarTargetItem && (sortBy === "date-desc" || sortBy === "similarity")) {
    return result
  }

  // 5. Similarity gradient sort mode: smooth nearest-neighbor visual transition
  if (sortBy === "similarity") {
    return getSimilaritySortedItems(result)
  }

  // 6. Fast Sorting logic (avoid expensive Intl.Collator / localeCompare)
  result.sort((a, b) => {
    if (sortBy === "date-desc") {
      const dA = a.dateTarget || a.dateAdded || ""
      const dB = b.dateTarget || b.dateAdded || ""
      if (dB !== dA) return dB < dA ? -1 : 1
      return a.name.localeCompare(b.name)
    }
    if (sortBy === "date-asc") {
      const dA = a.dateTarget || a.dateAdded || ""
      const dB = b.dateTarget || b.dateAdded || ""
      if (dA !== dB) return dA < dB ? -1 : 1
      return a.name.localeCompare(b.name)
    }
    if (sortBy === "score-desc") {
      const scoreA = a.quality ? a.quality.compositeScore : -1
      const scoreB = b.quality ? b.quality.compositeScore : -1
      if (scoreB !== scoreA) {
        return scoreB - scoreA
      }
      const resA = (a.width ?? 0) * (a.height ?? 0)
      const resB = (b.width ?? 0) * (b.height ?? 0)
      if (resB !== resA) {
        return resB - resA
      }
      const blurA = a.quality?.blurScore ?? 0
      const blurB = b.quality?.blurScore ?? 0
      if (blurB !== blurA) {
        return blurB - blurA
      }
      if (b.size !== a.size) {
        return b.size - a.size
      }
      const dA = a.dateTarget || a.dateAdded || ""
      const dB = b.dateTarget || b.dateAdded || ""
      if (dB !== dA) return dB < dA ? -1 : 1
      return a.name.localeCompare(b.name)
    }
    if (sortBy === "score-asc") {
      const scoreA = a.quality ? a.quality.compositeScore : 999
      const scoreB = b.quality ? b.quality.compositeScore : 999
      if (scoreA !== scoreB) {
        return scoreA - scoreB
      }
      const resA = (a.width ?? 0) * (a.height ?? 0)
      const resB = (b.width ?? 0) * (b.height ?? 0)
      if (resA !== resB) {
        return resA - resB
      }
      const blurA = a.quality?.blurScore ?? 100
      const blurB = b.quality?.blurScore ?? 100
      if (blurA !== blurB) {
        return blurA - blurB
      }
      if (a.size !== b.size) {
        return a.size - b.size
      }
      const dA = a.dateTarget || a.dateAdded || ""
      const dB = b.dateTarget || b.dateAdded || ""
      if (dA !== dB) return dA < dB ? -1 : 1
      return a.name.localeCompare(b.name)
    }
    if (sortBy === "size-desc") {
      if (b.size !== a.size) return b.size - a.size
      const dA = a.dateTarget || a.dateAdded || ""
      const dB = b.dateTarget || b.dateAdded || ""
      if (dB !== dA) return dB < dA ? -1 : 1
      return a.name.localeCompare(b.name)
    }
    if (sortBy === "size-asc") {
      if (a.size !== b.size) return a.size - b.size
      const dA = a.dateTarget || a.dateAdded || ""
      const dB = b.dateTarget || b.dateAdded || ""
      if (dA !== dB) return dA < dB ? -1 : 1
      return a.name.localeCompare(b.name)
    }
    return 0
  })

  return result
}

export interface MediaState {
  items: MediaItem[]
  cachedMetrics: CachedDashboardMetrics
  cachedDuplicateGroups: MediaItem[][]
  cachedRootItemCounts: Map<string, number>
  selectedItemId: string | null
  isLoading: boolean
  searchQuery: string
  filterType: "all" | "photo" | "video"
  filterReviewState: "all" | "pending" | "kept" | "trash"
  filterQuality:
    | "all"
    | "blurry"
    | "dark"
    | "duplicates"
    | "screenshots"
    | "small"
  sortBy:
    | "date-desc"
    | "date-asc"
    | "score-desc"
    | "score-asc"
    | "size-desc"
    | "size-asc"
    | "similarity"
  activeRootPath: string | null
  similarTargetItem: MediaItem | null
  similarRadius: number

  fetchMediaItems: (folderPath: string) => Promise<void>
  setItems: (items: MediaItem[]) => void
  setSearchQuery: (query: string) => void
  setSimilarTargetItem: (item: MediaItem | null) => void
  setSimilarRadius: (radius: number) => void
  findSimilarVisual: (item: MediaItem, radius?: number) => void
  setFilterType: (type: "all" | "photo" | "video") => void
  setFilterReviewState: (state: "all" | "pending" | "kept" | "trash") => void
  setFilterQuality: (
    quality:
      | "all"
      | "blurry"
      | "dark"
      | "duplicates"
      | "screenshots"
      | "small"
  ) => void
  setSortBy: (
    sort:
      | "date-desc"
      | "date-asc"
      | "score-desc"
      | "score-asc"
      | "size-desc"
      | "size-asc"
      | "similarity"
  ) => void
  setSelectedItemId: (id: string | null) => void
  setActiveRootPath: (path: string | null) => void
  updateItemOrientation: (idOrPath: string, orientation: number) => void
  updateItemReviewStates: (
    updates:
      | Map<string, "keep" | "delete" | "skipped" | "pending">
      | Record<string, "keep" | "delete" | "skipped" | "pending">
  ) => void
  /**
   * Adjusts the cached review counts for a decision change without touching `items`,
   * so a keep/delete costs O(changed ids) instead of a pass over the whole library.
   */
  applyDecisionMetrics: (
    mediaIds: Iterable<string>,
    prevDecisions: Record<string, "keep" | "delete" | "skipped">,
    nextDecisions: Record<string, "keep" | "delete" | "skipped">
  ) => void
  removeItems: (ids: string[]) => void
  getFilteredItems: () => MediaItem[]
  getDashboardMetrics: () => CachedDashboardMetrics
}

const DEFAULT_METRICS: CachedDashboardMetrics = {
  totalFiles: 0,
  photoCount: 0,
  videoCount: 0,
  totalSize: 0,
  keptCount: 0,
  trashCount: 0,
  pendingCount: 0,
  reviewedCount: 0,
  reviewProgress: 0,
  blurryItems: [],
  darkItems: [],
  duplicateItems: [],
  screenshotItems: [],
  smallItems: [],
  duplicateGroupsCount: 0,
  duplicateSavedBytes: 0,
  blurrySavedBytes: 0,
  totalWastedBytes: 0,
}

let indexedItems: MediaItem[] | null = null
let itemIndex = new Map<string, MediaItem>()

/** id → item lookup over `items`, rebuilt only the first time it is read after `items` changes */
export function getItemIndex(items: MediaItem[]): Map<string, MediaItem> {
  if (indexedItems !== items) {
    itemIndex = new Map(items.map((item) => [item.id, item]))
    indexedItems = items
  }
  return itemIndex
}

function computeMetricsForItems(items: MediaItem[]): CachedDashboardMetrics {
  let photoCount = 0
  let videoCount = 0
  let totalSize = 0
  let keptCount = 0
  let trashCount = 0
  let pendingCount = 0
  const blurryItems: MediaItem[] = []
  const darkItems: MediaItem[] = []
  const duplicateItems: MediaItem[] = []
  const screenshotItems: MediaItem[] = []
  const smallItems: MediaItem[] = []
  const groupsSet = new Set<string>()

  const scanState = useScanStore.getState()
  const isBusyScanning = scanState.isScanning || scanState.isPostProcessing

  const sessionDecisions = useSessionStore.getState().decisions
  for (const item of items) {
    if (item.mediaType === "photo") photoCount++
    else if (item.mediaType === "video") videoCount++
    totalSize += item.size || 0

    const activeState = sessionDecisions[item.id] || item.reviewState
    if (activeState === "keep") keptCount++
    else if (activeState === "delete") trashCount++
    else pendingCount++

    if (item.quality?.isBlurry) blurryItems.push(item)
    if (item.quality?.isDark) darkItems.push(item)
    if (!isBusyScanning && item.isDuplicate) {
      if (!item.isBestInDuplicateGroup) duplicateItems.push(item)
      if (item.duplicateGroupId) {
        groupsSet.add(item.duplicateGroupId)
      }
    }
    if (item.quality?.isScreenshot) screenshotItems.push(item)
    if (item.quality?.isSmall) smallItems.push(item)
  }

  const totalFiles = items.length
  const reviewedCount = keptCount + trashCount
  const reviewProgress = totalFiles > 0 ? Math.round((reviewedCount / totalFiles) * 100) : 0

  // Pause duplicate and wasted space byte calculations while scanning is active
  const duplicateSavedBytes = isBusyScanning
    ? 0
    : duplicateItems.reduce((sum, i) => sum + (i.size || 0), 0)
  const blurrySavedBytes = isBusyScanning
    ? 0
    : blurryItems.reduce((sum, i) => sum + (i.size || 0), 0)

  // Compute totalWastedBytes without double-counting items that are both duplicate and blurry/small
  let totalWastedBytes = 0
  if (!isBusyScanning) {
    const wastedIds = new Set<string>()
    for (const item of duplicateItems) wastedIds.add(item.id)
    for (const item of blurryItems) wastedIds.add(item.id)
    for (const item of smallItems) wastedIds.add(item.id)
    const allWastedItems = [...duplicateItems, ...blurryItems, ...smallItems]
    for (const item of allWastedItems) {
      if (wastedIds.has(item.id)) {
        totalWastedBytes += item.size || 0
        wastedIds.delete(item.id)
      }
    }
  }

  return {
    totalFiles,
    photoCount,
    videoCount,
    totalSize,
    keptCount,
    trashCount,
    pendingCount,
    reviewedCount,
    reviewProgress,
    blurryItems,
    darkItems,
    duplicateItems,
    screenshotItems,
    smallItems,
    duplicateGroupsCount: isBusyScanning ? 0 : groupsSet.size,
    duplicateSavedBytes,
    blurrySavedBytes,
    totalWastedBytes,
  }
}

function computeCaches(
  items: MediaItem[],
  activeRootPath: string | null = null
) {
  let targetItems = items
  if (activeRootPath && activeRootPath !== "all") {
    const normRoot = activeRootPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "")
    targetItems = items.filter((item) => {
      const itemNorm = item.path.replace(/\\/g, "/").toLowerCase()
      return itemNorm === normRoot || itemNorm.startsWith(normRoot + "/")
    })
  }

  const cachedMetrics = computeMetricsForItems(targetItems)

  const dupGroupsMap: Record<string, MediaItem[]> = {}
  const { settings } = useSettingsStore.getState()
  const roots = settings.folders.roots
    .filter((r) => r.scanned)
    .map((r) => ({ rawPath: r.path, norm: r.path.replace(/\\/g, "/").toLowerCase() }))
  const rootItemCounts = new Map<string, number>()

  const scanState = useScanStore.getState()
  const isBusyScanning = scanState.isScanning || scanState.isPostProcessing

  for (let i = 0; i < targetItems.length; i++) {
    const item = targetItems[i]
    if (!isBusyScanning && item.isDuplicate && item.duplicateGroupId) {
      if (!dupGroupsMap[item.duplicateGroupId]) {
        dupGroupsMap[item.duplicateGroupId] = []
      }
      dupGroupsMap[item.duplicateGroupId].push(item)
    }
  }

  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const normPath = item.path.replace(/\\/g, "/").toLowerCase()
    for (let rIdx = 0; rIdx < roots.length; rIdx++) {
      const rootNorm = roots[rIdx].norm.replace(/\/+$/, "")
      if (normPath === rootNorm || normPath.startsWith(rootNorm + "/")) {
        rootItemCounts.set(roots[rIdx].rawPath, (rootItemCounts.get(roots[rIdx].rawPath) || 0) + 1)
      }
    }
  }

  const groupSizeMap = new Map<string, number>()
  for (const key of Object.keys(dupGroupsMap)) {
    groupSizeMap.set(key, dupGroupsMap[key].reduce((acc, item) => acc + item.size, 0))
  }

  const cachedDuplicateGroups = isBusyScanning
    ? []
    : Object.keys(dupGroupsMap)
        .sort((a, b) => {
          const countDiff = dupGroupsMap[b].length - dupGroupsMap[a].length
          if (countDiff !== 0) return countDiff
          const sizeB = groupSizeMap.get(b) ?? 0
          const sizeA = groupSizeMap.get(a) ?? 0
          if (sizeB !== sizeA) return sizeB - sizeA
          return a < b ? -1 : a > b ? 1 : 0
        })
        .map((k) => dupGroupsMap[k])
        .filter((g) => g.length > 1)

  return { cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts: rootItemCounts }
}

// Incremented per fetchMediaItems call so a slow, superseded response cannot overwrite newer state
let fetchMediaItemsSeq = 0

export const useMediaStore: UseBoundStore<StoreApi<MediaState>> = create<MediaState>((set, get) => ({
  items: [],
  cachedMetrics: DEFAULT_METRICS,
  cachedDuplicateGroups: [],
  cachedRootItemCounts: new Map(),
  selectedItemId: null,
  isLoading: false,
  searchQuery: "",
  filterType: "all",
  filterReviewState: "all",
  filterQuality: "all",
  sortBy: "date-desc",
  activeRootPath: null,
  similarTargetItem: null,
  similarRadius: DEFAULT_SIMILARITY_RADIUS,

  setItems: (items) => {
    const { activeRootPath } = get()
    const { cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts } =
      computeCaches(items, activeRootPath)
    set({ items, cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts })
  },

  updateItemOrientation: (idOrPath: string, orientation: number) => {
    const { items, activeRootPath } = get()
    const updatedItems = items.map((item) =>
      item.id === idOrPath || item.path === idOrPath
        ? { ...item, orientation }
        : item
    )
    const { cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts } =
      computeCaches(updatedItems, activeRootPath)
    set({ items: updatedItems, cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts })
    void window.api.updateMediaOrientation(idOrPath, orientation)
  },

  updateItemReviewStates: (updates) => {
    const { items, activeRootPath } = get()
    const isMap = updates instanceof Map
    let hasChange = false

    const updatedItems = items.map((item) => {
      const newState = isMap
        ? (updates as Map<string, "keep" | "delete" | "skipped" | "pending">).get(item.id)
        : (updates as Record<string, "keep" | "delete" | "skipped" | "pending">)[item.id]

      if (newState !== undefined && item.reviewState !== newState) {
        hasChange = true
        return { ...item, reviewState: newState }
      }
      return item
    })

    if (!hasChange) return

    let targetItems = updatedItems
    if (activeRootPath && activeRootPath !== "all") {
      const normRoot = activeRootPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "")
      targetItems = updatedItems.filter((item) => {
        const itemNorm = item.path.replace(/\\/g, "/").toLowerCase()
        return itemNorm === normRoot || itemNorm.startsWith(normRoot + "/")
      })
    }
    const cachedMetrics = computeMetricsForItems(targetItems)

    set({ items: updatedItems, cachedMetrics })
  },

  applyDecisionMetrics: (mediaIds, prevDecisions, nextDecisions) => {
    const { items, activeRootPath, cachedMetrics } = get()
    const index = getItemIndex(items)
    const normRoot =
      activeRootPath && activeRootPath !== "all"
        ? activeRootPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "")
        : null

    let { keptCount, trashCount, pendingCount } = cachedMetrics
    let changed = false
    for (const id of mediaIds) {
      const item = index.get(id)
      if (!item) continue
      if (normRoot) {
        const itemNorm = item.path.replace(/\\/g, "/").toLowerCase()
        if (itemNorm !== normRoot && !itemNorm.startsWith(normRoot + "/")) continue
      }
      // Same bucketing as computeMetricsForItems: the decision wins over the stored state
      const before = prevDecisions[id] || item.reviewState
      const after = nextDecisions[id] || item.reviewState
      if (before === after) continue
      changed = true
      if (before === "keep") keptCount--
      else if (before === "delete") trashCount--
      else pendingCount--
      if (after === "keep") keptCount++
      else if (after === "delete") trashCount++
      else pendingCount++
    }
    if (!changed) return

    const reviewedCount = keptCount + trashCount
    set({
      cachedMetrics: {
        ...cachedMetrics,
        keptCount,
        trashCount,
        pendingCount,
        reviewedCount,
        reviewProgress:
          cachedMetrics.totalFiles > 0
            ? Math.round((reviewedCount / cachedMetrics.totalFiles) * 100)
            : 0,
      },
    })
  },

  removeItems: (ids: string[]) => {
    if (ids.length === 0) return
    const { items, activeRootPath } = get()
    const idSet = new Set(ids)
    const updatedItems = items.filter((item) => !idSet.has(item.id))
    const { cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts } =
      computeCaches(updatedItems, activeRootPath)
    set({
      items: updatedItems,
      cachedMetrics,
      cachedDuplicateGroups,
      cachedRootItemCounts,
    })
  },

  fetchMediaItems: async (folderPath: string) => {
    const requestSeq = ++fetchMediaItemsSeq
    set({ isLoading: true, activeRootPath: folderPath })
    try {
      // Always fetch all items to keep full store items map intact for all roots
      // Loaded a page at a time so no single IPC message carries the whole library; the store is
      // only updated once everything is in, so filters, counts and selection always see all of it
      const ids = await window.api.getMediaIds()
      const items: MediaItem[] = []
      for (let i = 0; i < ids.length && requestSeq === fetchMediaItemsSeq; i += MEDIA_PAGE_SIZE) {
        const page = await window.api.getMediaByIds(ids.slice(i, i + MEDIA_PAGE_SIZE))
        for (const item of page) items.push(item)
      }
      // A newer fetch (e.g. the user switched folders) superseded this one
      if (requestSeq !== fetchMediaItemsSeq) return

      // Filter out items belonging to disabled root folders
      const { settings } = useSettingsStore.getState()
      const disabledPrefixes = settings.folders.roots
        .filter((r) => !r.enabled)
        .map((r) => r.path.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, ""))

      const visibleItems =
        disabledPrefixes.length === 0
          ? items
          : items.filter((item) => {
              const normalizedPath = item.path.replace(/\\/g, "/").toLowerCase()
              return !disabledPrefixes.some(
                (prefix) =>
                  normalizedPath === prefix || normalizedPath.startsWith(prefix + "/")
              )
            })

      const { cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts } =
        computeCaches(visibleItems, folderPath)
      set({
        items: visibleItems,
        cachedMetrics,
        cachedDuplicateGroups,
        cachedRootItemCounts,
        isLoading: false,
      })

      // Automatically sync session checkpoint on fetch
      if (visibleItems.length > 0) {
        useSessionStore
          .getState()
          .initSession(folderPath, visibleItems.length)
          .catch(() => {})
      }
    } catch (e: unknown) {
      if (requestSeq !== fetchMediaItemsSeq) return
      const err = e as Error
      console.error("[media-store] fetchMediaItems failed:", err)
      toast.error("Failed to load media library", {
        description: err.message || "An unexpected error occurred while fetching media items.",
      })
      set({
        items: [],
        cachedMetrics: DEFAULT_METRICS,
        cachedDuplicateGroups: [],
        cachedRootItemCounts: new Map(),
        isLoading: false,
      })
    }
  },

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSimilarTargetItem: (similarTargetItem) => set({ similarTargetItem }),
  setSimilarRadius: (similarRadius) => set({ similarRadius }),
  findSimilarVisual: (item, radius) => {
    const configuredRadius =
      useSettingsStore.getState().settings?.quality?.similarityRadius ||
      DEFAULT_SIMILARITY_RADIUS
    set({
      similarTargetItem: item,
      similarRadius: radius ?? configuredRadius,
      searchQuery: "",
    })
    useUIStore.getState().setCurrentView("browse")
  },
  setFilterType: (filterType) => set({ filterType }),
  setFilterReviewState: (filterReviewState) => set({ filterReviewState }),
  setFilterQuality: (filterQuality) => set({ filterQuality }),
  setSortBy: (sortBy) => set({ sortBy }),
  setSelectedItemId: (selectedItemId) => set({ selectedItemId }),
  setActiveRootPath: (activeRootPath) => {
    const { items } = get()
    const { cachedMetrics, cachedDuplicateGroups, cachedRootItemCounts } =
      computeCaches(items, activeRootPath)
    set({
      activeRootPath,
      cachedMetrics,
      cachedDuplicateGroups,
      cachedRootItemCounts,
    })
  },

  getDashboardMetrics: () => {
    const { items, activeRootPath } = get()
    const targetItems =
      !activeRootPath || activeRootPath === "all"
        ? items
        : items.filter((item) => {
            const normRoot = activeRootPath
              .replace(/\\/g, "/")
              .toLowerCase()
              .replace(/\/+$/, "")
            const itemNorm = item.path.replace(/\\/g, "/").toLowerCase()
            return itemNorm === normRoot || itemNorm.startsWith(normRoot + "/")
          })

    return computeMetricsForItems(targetItems)
  },

  getFilteredItems: () => {
    const {
      items,
      activeRootPath,
      searchQuery,
      similarTargetItem,
      similarRadius,
      filterType,
      filterReviewState,
      filterQuality,
      sortBy,
    } = get()
    return filterAndSortItems(items, {
      activeRootPath,
      searchQuery,
      similarTargetItem,
      similarRadius,
      filterType,
      filterReviewState,
      filterQuality,
      sortBy,
      decisions: useSessionStore.getState().decisions,
    })
  },
}))

export const mediaStore = useMediaStore
