import { create } from "zustand"
import { toast } from "sonner"
import type {
  OrganizePreviewItem,
  OrganizeProgressPayload,
} from "../../shared/types/ipc"
import { useMediaStore } from "./media-store"

export interface OrganizeResult {
  mode: "move" | "copy"
  destination: string
  totalCount: number
  succeededCount: number
  failures: { file: string; error: string }[]
  /** Set when the whole run was rejected (e.g. not enough disk space) */
  errorMessage?: string
}

interface OrganizeState {
  isExecuting: boolean
  progress: OrganizeProgressPayload | null
  lastResult: OrganizeResult | null
  startOrganization: (
    activeRootPath: string | string[],
    previewItems: OrganizePreviewItem[],
    preserveOriginals: boolean,
    destination: string
  ) => Promise<void>
  clearResult: () => void
}

let cleanupProgressListener: (() => void) | null = null

export const useOrganizeStore = create<OrganizeState>((set) => ({
  isExecuting: false,
  progress: null,
  lastResult: null,

  startOrganization: async (
    activeRootPath: string | string[],
    previewItems: OrganizePreviewItem[],
    preserveOriginals: boolean,
    destination: string
  ) => {
    if (previewItems.length === 0) return
    const count = previewItems.length
    const mode = preserveOriginals ? "copy" : "move"
    const verb = preserveOriginals ? "copied" : "moved"
    const failures: OrganizeResult["failures"] = []

    if (cleanupProgressListener) {
      cleanupProgressListener()
      cleanupProgressListener = null
    }

    set({
      isExecuting: true,
      lastResult: null,
      progress: {
        processedCount: 0,
        totalCount: count,
        currentFile: "",
        success: true,
      },
    })

    cleanupProgressListener = window.api.onOrganizeProgress((p) => {
      if (!p.success) {
        failures.push({ file: p.currentFile, error: p.error || "Unknown error" })
      }
      set({ progress: p })
    })

    try {
      const res = await window.api.executeOrganization(
        activeRootPath,
        previewItems,
        preserveOriginals
      )

      if (!res.ok) {
        const errorMessage =
          res.error.code === "UNKNOWN"
            ? res.error.message
            : res.error.code === "DISK_FULL"
              ? "Not enough free space on the destination drive"
              : res.error.code
        set({
          lastResult: { mode, destination, totalCount: count, succeededCount: 0, failures: [], errorMessage },
        })
        toast.error("File organization failed", { description: errorMessage })
        return
      }

      const succeededCount = count - failures.length
      set({
        lastResult: { mode, destination, totalCount: count, succeededCount, failures: [...failures] },
      })
      if (failures.length === 0) {
        toast.success(`Files ${verb}`, {
          description: `${succeededCount} ${succeededCount === 1 ? "file" : "files"} ${verb} into date folders.`,
        })
      } else {
        toast.warning("File organization finished with errors", {
          description: `${succeededCount} ${verb}, ${failures.length} failed.`,
        })
      }

      if (activeRootPath) {
        const fetchTarget =
          typeof activeRootPath === "string"
            ? activeRootPath
            : activeRootPath.length === 1
            ? activeRootPath[0]
            : "all"
        await useMediaStore.getState().fetchMediaItems(fetchTarget)
      }
    } catch (e: unknown) {
      const err = e as Error
      console.error("Execution failed:", err)
      const errorMessage = err.message || "An unexpected error occurred during execution."
      set({
        lastResult: { mode, destination, totalCount: count, succeededCount: 0, failures: [], errorMessage },
      })
      toast.error("File organization failed", { description: errorMessage })
    } finally {
      if (cleanupProgressListener) {
        cleanupProgressListener()
        cleanupProgressListener = null
      }
      set({ isExecuting: false, progress: null })
    }
  },

  clearResult: () => set({ lastResult: null }),
}))
