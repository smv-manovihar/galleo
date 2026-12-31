import { useMemo } from "react"
import { create } from "zustand"
import { toast } from "sonner"
import type { UseBoundStore, StoreApi } from "zustand"
import type {
  SessionCheckpoint,
  UndoableAction,
} from "../../shared/types/session"
import type { MediaItem } from "../../shared/types/media"
import { useMediaStore, getItemIndex } from "./media-store"
import { MAX_UNDO_ENTRIES } from "../../shared/constants"

export interface TrashingProgress {
  isActive: boolean
  totalCount: number
  successCount: number
  label: string
  isDone?: boolean
}

export interface SessionState {
  checkpoint: SessionCheckpoint | null
  currentIndex: number
  decisions: Record<string, "keep" | "delete" | "skipped">
  undoStack: UndoableAction[]
  isCommitting: boolean
  trashingProgress: TrashingProgress | null

  initSession: (folderPath: string, totalFilesCount: number) => Promise<void>
  submitDecision: (
    mediaId: string,
    state: "keep" | "delete" | "skipped",
    item: MediaItem,
    source: "culling" | "browse" | "duplicates",
    batchId?: string
  ) => Promise<void>
  submitBatchDecisions: (
    updates: {
      mediaId: string
      state: "keep" | "delete" | "skipped"
      prevState?: "keep" | "delete" | "skipped" | "pending"
    }[],
    source: "culling" | "browse" | "duplicates",
    batchId?: string
  ) => Promise<void>
  undo: (sourceFilter?: "culling" | "browse" | "duplicates") => Promise<boolean>
  bulkChangeDecisions: (
    mediaIds: string[],
    newDecision: "keep" | "delete"
  ) => Promise<void>
  commitDeletions: (
    specificMediaIds?: string[]
  ) => Promise<{
    successCount: number
    failedPaths: string[] | null
    failureReason?: string
  }>
  startTrashingInBackground: (
    specificMediaIds?: string[],
    label?: string
  ) => Promise<void>
  clearSession: () => Promise<void>
  getProgress: () => { reviewed: number; total: number; percentage: number }
  saveCheckpointDebounced: (checkpoint: SessionCheckpoint) => void
}

const CHECKPOINT_SAVE_DEBOUNCE_MS = 800
const REVIEW_FLUSH_DEBOUNCE_MS = 800

// --- Checkpoint save machinery ---
let checkpointSaveTimer: ReturnType<typeof setTimeout> | null = null
let pendingCheckpoint: SessionCheckpoint | null = null

function scheduleCheckpointSave(checkpoint: SessionCheckpoint): void {
  pendingCheckpoint = checkpoint
  if (checkpointSaveTimer !== null) return
  checkpointSaveTimer = setTimeout(() => {
    checkpointSaveTimer = null
    const checkpointToSave = pendingCheckpoint
    pendingCheckpoint = null
    if (checkpointToSave !== null) {
      void window.api.saveSessionCheckpoint(checkpointToSave)
    }
  }, CHECKPOINT_SAVE_DEBOUNCE_MS)
}

export function cancelPendingCheckpointSave(): void {
  if (checkpointSaveTimer !== null) {
    clearTimeout(checkpointSaveTimer)
    checkpointSaveTimer = null
    pendingCheckpoint = null
  }
}

export function flushPendingCheckpointSave(): void {
  if (checkpointSaveTimer !== null) {
    clearTimeout(checkpointSaveTimer)
    checkpointSaveTimer = null
    if (pendingCheckpoint !== null) {
      void window.api.saveSessionCheckpoint(pendingCheckpoint)
      pendingCheckpoint = null
    }
  }
}

// --- Review write queue (Map: last-write-wins per mediaId) ---
const pendingReviews = new Map<string, "keep" | "delete" | "skipped" | "pending">()
let activeFlushSessionId: string | null = null
let reviewFlushTimer: ReturnType<typeof setTimeout> | null = null

function scheduleReviewFlush(sessionId: string): void {
  activeFlushSessionId = sessionId
  if (reviewFlushTimer !== null) return // timer already running — map will accumulate with latest sessionId
  reviewFlushTimer = setTimeout(() => {
    reviewFlushTimer = null
    const targetSessionId = activeFlushSessionId || sessionId
    const batch = [...pendingReviews.entries()]
    pendingReviews.clear()
    if (batch.length > 0 && targetSessionId) {
      void window.api.updateReviews(
        targetSessionId,
        batch.map(([mediaId, state]) => ({ mediaId, state }))
      )
    }
  }, REVIEW_FLUSH_DEBOUNCE_MS)
}

export function flushPendingReviews(sessionId: string): void {
  if (reviewFlushTimer !== null) {
    clearTimeout(reviewFlushTimer)
    reviewFlushTimer = null
  }
  const batch = [...pendingReviews.entries()]
  pendingReviews.clear()
  if (batch.length > 0) {
    void window.api.updateReviews(
      sessionId,
      batch.map(([mediaId, state]) => ({ mediaId, state }))
    )
  }
}

if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    flushPendingCheckpointSave()
    const sid = useSessionStore.getState().checkpoint?.sessionId
    if (sid) {
      flushPendingReviews(sid)
    }
  })
}

let activeInitPromise: Promise<void> | null = null
let activeInitFolder: string | null = null

export const useSessionStore: UseBoundStore<StoreApi<SessionState>> = create<SessionState>((set, get) => ({
  checkpoint: null,
  currentIndex: 0,
  decisions: {},
  undoStack: [],
  isCommitting: false,
  trashingProgress: null,

  initSession: async (folderPath: string, totalFilesCount: number) => {
    const normFolder = folderPath
      .replace(/\\/g, "/")
      .toLowerCase()
      .replace(/\/+$/, "")
    if (activeInitPromise && activeInitFolder === normFolder) {
      return activeInitPromise
    }

    activeInitFolder = normFolder
    activeInitPromise = (async () => {
      try {
        const existing = await window.api.getSessionCheckpoint(folderPath)

        if (existing) {
          let checkpoint = existing
          if (existing.totalFiles !== totalFilesCount) {
            checkpoint = { ...existing, totalFiles: totalFilesCount }
            await window.api.saveSessionCheckpoint(checkpoint)
          }

          // Sync decisions with media store items, preserving existing SQLite review states
          const mediaStore = useMediaStore.getState()
          const decisions = { ...checkpoint.decisions }
          if (mediaStore.items.length > 0) {
            const updatesToApply: Record<string, "keep" | "delete" | "skipped" | "pending"> = {}
            let hasAnyChange = false

            for (const item of mediaStore.items) {
              const targetState = decisions[item.id] || (item.reviewState && item.reviewState !== "pending" ? item.reviewState : "pending")
              if (item.reviewState && item.reviewState !== "pending" && !decisions[item.id]) {
                decisions[item.id] = item.reviewState as "keep" | "delete" | "skipped"
              }
              if (item.reviewState !== targetState) {
                updatesToApply[item.id] = targetState as "keep" | "delete" | "skipped" | "pending"
                hasAnyChange = true
              }
            }

            if (hasAnyChange) {
              useMediaStore.getState().updateItemReviewStates(updatesToApply)
            }
          }

          set({
            checkpoint: { ...checkpoint, decisions },
            currentIndex: checkpoint.currentIndex,
            decisions,
            undoStack: checkpoint.undoStack,
          })
        } else {
          const sessionId = `session_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
          const mediaStore = useMediaStore.getState()
          const initialDecisions: Record<string, "keep" | "delete" | "skipped"> = {}

          if (mediaStore.items.length > 0) {
            for (const item of mediaStore.items) {
              if (item.reviewState && item.reviewState !== "pending") {
                initialDecisions[item.id] = item.reviewState as "keep" | "delete" | "skipped"
              }
            }
          }

          const freshCheckpoint: SessionCheckpoint = {
            sessionId,
            folderPath,
            totalFiles: totalFilesCount,
            currentIndex: 0,
            decisions: initialDecisions,
            undoStack: [],
            savedAt: new Date().toISOString(),
          }
          await window.api.saveSessionCheckpoint(freshCheckpoint)

          set({
            checkpoint: freshCheckpoint,
            currentIndex: 0,
            decisions: initialDecisions,
            undoStack: [],
          })
        }
      } catch {
        // Fallback
        set({ checkpoint: null, currentIndex: 0, decisions: {}, undoStack: [] })
      } finally {
        activeInitPromise = null
        activeInitFolder = null
      }
    })()

    return activeInitPromise
  },

  submitDecision: async (
    mediaId: string,
    state: "keep" | "delete" | "skipped",
    item: MediaItem,
    source: "culling" | "browse" | "duplicates",
    batchId?: string
  ) => {
    const { checkpoint, currentIndex, decisions, undoStack } = get()
    if (!checkpoint) {
      console.warn("[session-store] submitDecision called with no active checkpoint — decision dropped for:", mediaId)
      return
    }

    // Create Undoable Action
    const actionId = `action_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
    const prevReviewState = decisions[mediaId] ?? item.reviewState ?? "pending"
    const previousState = { reviewState: prevReviewState }
    const newState = { reviewState: state, source, batchId }

    const undoAction: UndoableAction = {
      id: actionId,
      type:
        state === "keep"
          ? "mark-keep"
          : state === "delete"
            ? "mark-delete"
            : "skip",
      mediaId,
      timestamp: Date.now(),
      previousState,
      newState,
    }

    const nextIndex = currentIndex + 1
    const updatedDecisions = { ...decisions, [mediaId]: state }
    const updatedUndoStack = [...undoStack, undoAction].slice(-MAX_UNDO_ENTRIES)

    const updatedCheckpoint: SessionCheckpoint = {
      ...checkpoint,
      currentIndex: nextIndex,
      decisions: updatedDecisions,
      undoStack: updatedUndoStack,
      savedAt: new Date().toISOString(),
    }

    // Update state locally synchronously
    set({
      checkpoint: updatedCheckpoint,
      currentIndex: nextIndex,
      decisions: updatedDecisions,
      undoStack: updatedUndoStack,
    })

    // Items stay untouched (components layer decisions on top); only the review counts move
    useMediaStore.getState().applyDecisionMetrics([mediaId], decisions, updatedDecisions)

    // Schedule debounced checkpoint save in background (non-blocking)
    scheduleCheckpointSave(updatedCheckpoint)

    // Queue review write — flushed as a batch on trailing-edge throttle
    pendingReviews.set(mediaId, state)
    scheduleReviewFlush(checkpoint.sessionId)
  },

  submitBatchDecisions: async (
    updates: {
      mediaId: string
      state: "keep" | "delete" | "skipped"
      prevState?: "keep" | "delete" | "skipped" | "pending"
    }[],
    source: "culling" | "browse" | "duplicates",
    batchId?: string
  ) => {
    const { checkpoint, decisions, undoStack } = get()
    if (!checkpoint || updates.length === 0) return

    const now = Date.now()
    const baseBatchId =
      batchId || `batch_${now}_${Math.random().toString(36).substr(2, 9)}`
    const newActions: UndoableAction[] = []
    const updatedDecisions = { ...decisions }
    const itemMap = getItemIndex(useMediaStore.getState().items)

    for (const { mediaId, state, prevState } of updates) {
      const item = itemMap.get(mediaId)
      const resolvedPrevState =
        prevState !== undefined
          ? prevState
          : (decisions[mediaId] ?? item?.reviewState ?? "pending")
      const actionId = `action_${now}_${Math.random().toString(36).substr(2, 9)}`

      newActions.push({
        id: actionId,
        type:
          state === "keep"
            ? "mark-keep"
            : state === "delete"
              ? "mark-delete"
              : "skip",
        mediaId,
        timestamp: now,
        previousState: { reviewState: resolvedPrevState },
        newState: { reviewState: state, source, batchId: baseBatchId },
      })
      updatedDecisions[mediaId] = state
      pendingReviews.set(mediaId, state)
    }

    const updatedUndoStack = [...undoStack, ...newActions].slice(-MAX_UNDO_ENTRIES)
    const updatedCheckpoint: SessionCheckpoint = {
      ...checkpoint,
      decisions: updatedDecisions,
      undoStack: updatedUndoStack,
      savedAt: new Date().toISOString(),
    }

    // Update state locally synchronously
    set({
      checkpoint: updatedCheckpoint,
      decisions: updatedDecisions,
      undoStack: updatedUndoStack,
    })

    // Items stay untouched (components layer decisions on top); only the review counts move
    useMediaStore.getState().applyDecisionMetrics(
      updates.map((u) => u.mediaId),
      decisions,
      updatedDecisions
    )

    // Schedule debounced checkpoint save in background (non-blocking)
    scheduleCheckpointSave(updatedCheckpoint)

    // Queue review write — flushed as a batch on trailing-edge throttle
    scheduleReviewFlush(checkpoint.sessionId)
  },

  undo: async (sourceFilter?: "culling" | "browse" | "duplicates") => {
    const { checkpoint, undoStack, decisions } = get()
    if (!checkpoint || undoStack.length === 0) return false

    const poppedStack = [...undoStack]
    let targetIndex = -1

    if (sourceFilter) {
      for (let i = poppedStack.length - 1; i >= 0; i--) {
        if (poppedStack[i].newState.source === sourceFilter) {
          targetIndex = i
          break
        }
      }
    } else {
      targetIndex = poppedStack.length - 1
    }

    if (targetIndex === -1) return false

    const actionToUndo = poppedStack[targetIndex]
    const batchId = actionToUndo.newState.batchId

    const actionsToRevert: UndoableAction[] = []
    let nextStack: UndoableAction[]
    if (batchId) {
      nextStack = []
      for (let i = 0; i < poppedStack.length; i++) {
        if (poppedStack[i].newState.batchId === batchId) {
          actionsToRevert.push(poppedStack[i])
        } else {
          nextStack.push(poppedStack[i])
        }
      }
    } else {
      actionsToRevert.push(actionToUndo)
      nextStack = poppedStack.filter((_, idx) => idx !== targetIndex)
    }

    // Revert decisions
    const updatedDecisions = { ...decisions }
    const reviewsToUpdate: {
      mediaId: string
      state: "keep" | "delete" | "skipped" | "pending"
    }[] = []

    for (const action of actionsToRevert) {
      const prevReviewState = (action.previousState.reviewState ||
        "pending") as "keep" | "delete" | "skipped" | "pending"
      if (prevReviewState === "pending") {
        delete updatedDecisions[action.mediaId]
      } else {
        updatedDecisions[action.mediaId] = prevReviewState
      }
      reviewsToUpdate.push({
        mediaId: action.mediaId,
        state: prevReviewState,
      })
    }

    const prevIndex = Math.max(
      0,
      checkpoint.currentIndex - actionsToRevert.length
    )

    const updatedCheckpoint: SessionCheckpoint = {
      ...checkpoint,
      currentIndex: prevIndex,
      decisions: updatedDecisions,
      undoStack: nextStack,
      savedAt: new Date().toISOString(),
    }

    // Revert media store review states synchronously before setting state
    const actionMap = new Map<
      string,
      "keep" | "delete" | "skipped" | "pending"
    >(
      actionsToRevert.map((a) => [
        a.mediaId,
        (a.previousState.reviewState || "pending") as
          | "keep"
          | "delete"
          | "skipped"
          | "pending",
      ])
    )

    useMediaStore.getState().updateItemReviewStates(actionMap)

    set({
      checkpoint: updatedCheckpoint,
      currentIndex: prevIndex,
      decisions: updatedDecisions,
      undoStack: nextStack,
    })
    useMediaStore.getState().applyDecisionMetrics(actionMap.keys(), decisions, updatedDecisions)

    // Schedule debounced checkpoint save in background (non-blocking)
    scheduleCheckpointSave(updatedCheckpoint)

    // Queue reverted review states — Map overwrites any previous pending writes
    for (const { mediaId, state } of reviewsToUpdate) {
      pendingReviews.set(mediaId, state)
    }
    scheduleReviewFlush(checkpoint.sessionId)

    return true
  },

  bulkChangeDecisions: async (
    mediaIds: string[],
    newDecision: "keep" | "delete"
  ) => {
    const { checkpoint, decisions, undoStack } = get()
    if (!checkpoint) return

    const mediaIdSet = new Set(mediaIds)
    const updatedDecisions = { ...decisions }

    const updatedUndoStack = undoStack.map((a) => {
      if (mediaIdSet.has(a.mediaId)) {
        updatedDecisions[a.mediaId] = newDecision
        return {
          ...a,
          type:
            newDecision === "keep"
              ? ("mark-keep" as const)
              : ("mark-delete" as const),
          newState: { ...a.newState, reviewState: newDecision },
        }
      }
      return a
    })

    const updatedCheckpoint: SessionCheckpoint = {
      ...checkpoint,
      decisions: updatedDecisions,
      undoStack: updatedUndoStack,
      savedAt: new Date().toISOString(),
    }

    // Sync media store review states
    const updateMap = new Map<string, "keep" | "delete">()
    for (const id of mediaIds) {
      updateMap.set(id, newDecision)
    }
    useMediaStore.getState().updateItemReviewStates(updateMap)

    set({
      decisions: updatedDecisions,
      undoStack: updatedUndoStack,
      checkpoint: updatedCheckpoint,
    })
    useMediaStore.getState().applyDecisionMetrics(mediaIds, decisions, updatedDecisions)

    // Schedule debounced checkpoint save
    scheduleCheckpointSave(updatedCheckpoint)

    // Queue all changed reviews
    for (const mediaId of mediaIds) {
      pendingReviews.set(mediaId, newDecision)
    }
    scheduleReviewFlush(checkpoint.sessionId)
  },

  commitDeletions: async (specificMediaIds?: string[]) => {
    const { checkpoint, decisions } = get()
    set({ isCommitting: true })

    // Retrieve full media objects from browser store to locate file paths
    const mediaStore = useMediaStore.getState()
    const mediaStoreItems = mediaStore.items
    const itemMap = new Map(mediaStoreItems.map((i: MediaItem) => [i.id, i]))

    const targets =
      specificMediaIds ||
      mediaStoreItems
        .filter((i) => (decisions[i.id] ?? i.reviewState) === "delete")
        .map((i) => i.id)

    const pathsToDelete: string[] = []
    const idsToTrash: string[] = []

    for (const mediaId of targets) {
      const item = itemMap.get(mediaId)
      if (!item) continue
      const isDeleteTarget =
        decisions[mediaId] === "delete" ||
        item.reviewState === "delete"
      if (isDeleteTarget) {
        pathsToDelete.push(item.path)
        idsToTrash.push(mediaId)
      }
    }

    let successCount = 0
    let failedPaths: string[] | null = null
    let failureReason: string | undefined
    let trashedIds: string[] = []

    if (pathsToDelete.length > 0) {
      const res = await window.api.trashFiles(pathsToDelete)
      if (res.ok) {
        const successSet = new Set(res.data.successfulPaths)
        trashedIds = idsToTrash.filter((_, idx) => successSet.has(pathsToDelete[idx]))
        successCount = trashedIds.length
        if (res.data.failures.length > 0) {
          failedPaths = res.data.failures.map((f) => f.path)
          failureReason = res.data.failures[0].reason
        }
      } else {
        failedPaths = [...pathsToDelete]
        failureReason =
          res.error.code === "UNKNOWN" ? res.error.message : res.error.code
      }
    }

    // Synchronously purge only the items that actually left disk
    if (trashedIds.length > 0) {
      mediaStore.removeItems(trashedIds)
    }

    if (checkpoint) {
      if (specificMediaIds) {
        // Flush queued reviews before committing so DB is consistent
        flushPendingReviews(checkpoint.sessionId)
        // Partial commit (e.g. for exact duplicates)
        const updatedDecisions = { ...decisions }
        for (const mediaId of specificMediaIds) {
          delete updatedDecisions[mediaId]
        }

        const targetSet = new Set(specificMediaIds)
        const updatedUndoStack = checkpoint.undoStack.filter(
          (action) => !targetSet.has(action.mediaId)
        )

        const newIndex = Math.max(0, checkpoint.currentIndex - trashedIds.length)

        const updatedCheckpoint: SessionCheckpoint = {
          ...checkpoint,
          currentIndex: newIndex,
          decisions: updatedDecisions,
          undoStack: updatedUndoStack,
          savedAt: new Date().toISOString(),
        }

        cancelPendingCheckpointSave()
        await window.api.saveSessionCheckpoint(updatedCheckpoint)
        if (checkpoint.folderPath) {
          await useMediaStore.getState().fetchMediaItems(checkpoint.folderPath)
        }

        set({
          checkpoint: updatedCheckpoint,
          currentIndex: newIndex,
          decisions: updatedDecisions,
          undoStack: updatedUndoStack,
          isCommitting: false,
        })
      } else {
        // Full commit: Flush queued reviews then clear session.
        // Cancel any queued debounced save first so a stale timer cannot
        // re-create the session row after it was deleted.
        flushPendingReviews(checkpoint.sessionId)
        cancelPendingCheckpointSave()
        await window.api.clearSession(checkpoint.folderPath)

        // Clear localStorage active tab and group index for this folder
        if (typeof localStorage !== "undefined") {
          localStorage.removeItem(`duplicates_active_tab_${checkpoint.folderPath}`)
          localStorage.removeItem(
            `duplicates_manual_group_index_${checkpoint.folderPath}`
          )
        }

        // Re-fetch folders data to sync UI
        if (checkpoint.folderPath) {
          await useMediaStore.getState().fetchMediaItems(checkpoint.folderPath)
        }

        // Reset store states
        set({
          checkpoint: null,
          currentIndex: 0,
          decisions: {},
          undoStack: [],
          isCommitting: false,
        })
      }
    } else {
      const activeRoot = mediaStore.activeRootPath
      if (activeRoot) {
        await mediaStore.fetchMediaItems(activeRoot)
      }
      set({ isCommitting: false })
    }

    return { successCount, failedPaths, failureReason }
  },

  startTrashingInBackground: async (
    specificMediaIds?: string[],
    label = "Trashing files..."
  ) => {
    const mediaStoreItems = useMediaStore.getState().items
    const itemMap = new Map(mediaStoreItems.map((i: MediaItem) => [i.id, i]))
    const decisions = get().decisions
    const targets =
      specificMediaIds ||
      mediaStoreItems
        .filter((i) => (decisions[i.id] ?? i.reviewState) === "delete")
        .map((i) => i.id)

    let totalCount = 0
    for (const id of targets) {
      const state = decisions[id] ?? itemMap.get(id)?.reviewState
      if (state === "delete") {
        totalCount++
      }
    }
    if (totalCount === 0 && targets.length > 0) {
      totalCount = targets.length
    }

    set({
      trashingProgress: {
        isActive: true,
        totalCount,
        successCount: 0,
        label,
      },
    })

    const toastId = "trashing-status-toast"
    if (totalCount > 0) {
      toast.success("Trashing started", {
        id: toastId,
        description: `Moving ${totalCount} file${totalCount !== 1 ? "s" : ""} to trash in background.`,
      })
    }

    try {
      const { successCount, failedPaths, failureReason } =
        await get().commitDeletions(specificMediaIds)
      set((state) => ({
        trashingProgress: state.trashingProgress
          ? {
              ...state.trashingProgress,
              isActive: false,
              successCount,
              isDone: true,
            }
          : null,
      }))

      if (failedPaths && failedPaths.length > 0) {
        toast.error("Trashing complete with issues", {
          id: toastId,
          description: `Moved ${successCount} file${successCount !== 1 ? "s" : ""} to trash, ${failedPaths.length} failed${failureReason ? `: ${failureReason}` : "."}`,
        })
      } else {
        toast.success("Trashing complete", {
          id: toastId,
          description: `Successfully moved ${successCount} file${successCount !== 1 ? "s" : ""} to trash.`,
        })
      }
    } catch (err) {
      console.error("Trashing background operation failed:", err)
      toast.error("Trashing failed", {
        id: toastId,
        description: "An error occurred while moving files to trash.",
      })
      set({ trashingProgress: null })
    } finally {
      setTimeout(() => {
        set((state) => {
          if (state.trashingProgress && !state.trashingProgress.isActive) {
            return { trashingProgress: null }
          }
          return {}
        })
      }, 3000)
    }
  },

  clearSession: async () => {
    const { checkpoint } = get()
    if (!checkpoint) return

    flushPendingReviews(checkpoint.sessionId)
    cancelPendingCheckpointSave()
    await window.api.clearSession(checkpoint.folderPath)

    // Clear localStorage active tab and group index for this folder
    localStorage.removeItem(`duplicates_active_tab_${checkpoint.folderPath}`)
    localStorage.removeItem(
      `duplicates_manual_group_index_${checkpoint.folderPath}`
    )

    await useMediaStore.getState().fetchMediaItems(checkpoint.folderPath)

    set({
      checkpoint: null,
      currentIndex: 0,
      decisions: {},
      undoStack: [],
    })
  },

  getProgress: () => {
    const { checkpoint, decisions } = get()
    if (!checkpoint) return { reviewed: 0, total: 0, percentage: 0 }

    const reviewed = Object.keys(decisions).length
    const total = checkpoint.totalFiles
    const percentage = total > 0 ? Math.min(100, Math.round((reviewed / total) * 100)) : 0

    return { reviewed, total, percentage }
  },

  saveCheckpointDebounced: (checkpoint) => scheduleCheckpointSave(checkpoint),
}))

if (typeof window !== "undefined" && window.api?.getTrashStatus) {
  window.api
    .getTrashStatus()
    .then((status) => {
      if (status.isTrashing && status.progress) {
        useSessionStore.setState({
          trashingProgress: {
            isActive: true,
            totalCount: status.progress.totalCount,
            successCount: status.progress.processedCount,
            label: "Trashing files...",
          },
        })
      }
    })
    .catch(() => {})
}

if (typeof window !== "undefined" && window.api?.onTrashProgress) {
  window.api.onTrashProgress((payload) => {
    useSessionStore.setState((state: SessionState) => {
      if (!state.trashingProgress) {
        return {
          trashingProgress: {
            isActive: true,
            totalCount: payload.totalCount,
            successCount: payload.processedCount,
            label: "Trashing files...",
          },
        }
      }
      return {
        trashingProgress: {
          ...state.trashingProgress,
          successCount: payload.processedCount,
          totalCount: Math.max(
            state.trashingProgress.totalCount,
            payload.totalCount
          ),
        },
      }
    })
  })
}

if (typeof window !== "undefined" && window.api?.onTrashComplete) {
  window.api.onTrashComplete((payload) => {
    useSessionStore.setState((state: SessionState) => {
      if (!state.trashingProgress) return state
      return {
        trashingProgress: {
          ...state.trashingProgress,
          isActive: false,
          successCount: payload.successCount,
          isDone: true,
        },
      }
    })
    setTimeout(() => {
      useSessionStore.setState((state: SessionState) => {
        if (state.trashingProgress && !state.trashingProgress.isActive) {
          return { trashingProgress: null }
        }
        return state
      })
    }, 3000)
  })
}

/**
 * The item as the UI should show it: this session's decision layered over the stored review state.
 * Decisions no longer rewrite `items`, so anything rendering review state reads it through here.
 */
export function useReviewedItem(item: MediaItem): MediaItem {
  const decision = useSessionStore((s) => s.decisions[item.id])
  return useMemo(
    () => (decision && decision !== item.reviewState ? { ...item, reviewState: decision } : item),
    [item, decision]
  )
}
