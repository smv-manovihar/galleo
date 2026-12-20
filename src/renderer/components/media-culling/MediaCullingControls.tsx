import React, { useState, useMemo } from "react"
import type { MediaItem } from "../../../shared/types/media"
import type { UndoableAction } from "../../../shared/types/session"
import { useMediaStore } from "../../stores/media-store"
import { Button } from "@/components/ui/button"
import { Undo2, History, Bookmark, Trash2 } from "lucide-react"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import {
  MediaCullingHistoryDialog,
  type MediaCullingHistoryDialogItem,
} from "./MediaCullingHistoryDialog"

import { ShortcutHint } from "../common/ShortcutHint"
interface MediaCullingControlsProps {
  undoStack: UndoableAction[]
  allItems: MediaItem[]
  onUndo: () => void
  onDelete: () => void
  onKeep: () => void
  onBulkChangeDecisions: (
    mediaIds: string[],
    decision: "keep" | "delete"
  ) => Promise<void>
  disabled?: boolean
  isHistoryOpen?: boolean
  onHistoryOpenChange?: (open: boolean) => void
}

const NO_ITEMS: MediaItem[] = []

export const MediaCullingControls: React.FC<MediaCullingControlsProps> = ({
  undoStack,
  allItems,
  onUndo,
  onDelete,
  onKeep,
  onBulkChangeDecisions,
  disabled = false,
  isHistoryOpen: controlledHistoryOpen,
  onHistoryOpenChange,
}) => {
  const [internalHistoryOpen, setInternalHistoryOpen] = useState(false)
  const isHistoryOpen =
    controlledHistoryOpen !== undefined
      ? controlledHistoryOpen
      : internalHistoryOpen
  const setIsHistoryOpen = onHistoryOpenChange ?? setInternalHistoryOpen
  // The history list is the only reader; while it is closed, skip the library subscription
  const storeItems = useMediaStore((s) => (isHistoryOpen ? s.items : NO_ITEMS))

  // Filter to culling-source actions only — the shared undoStack also contains
  // duplicate-audit and browse decisions which must not appear here.
  const cullingUndoCount = useMemo(
    () => undoStack.filter((a) => a.newState.source === "culling").length,
    [undoStack]
  )

  // Map UndoableActions to standard MediaCullingHistoryDialogItem format
  const historyItems = useMemo<MediaCullingHistoryDialogItem[]>(() => {
    if (!isHistoryOpen || undoStack.length === 0) return []
    const itemMap = new Map<string, MediaItem>()
    for (const item of allItems) {
      itemMap.set(item.id, item)
    }

    const storeItemMap = new Map<string, MediaItem>()
    for (const item of storeItems) {
      storeItemMap.set(item.id, item)
    }

    return undoStack
      .filter((action) => action.newState.source === "culling")
      .map((action) => {
        const item = itemMap.get(action.mediaId) ?? storeItemMap.get(action.mediaId)
        let currentDecision: "keep" | "delete" | "skipped" | "pending"
        if (action.type === "mark-keep") {
          currentDecision = "keep"
        } else if (action.type === "mark-delete") {
          currentDecision = "delete"
        } else if (action.type === "skip") {
          currentDecision = "skipped"
        } else {
          currentDecision = "pending"
        }

        return {
          id: action.id,
          mediaId: action.mediaId,
          name: item?.name ?? action.mediaId,
          thumbnailPath: item?.thumbnailPath,
          path: item?.path ?? "",
          currentDecision,
          mediaItem: item,
        }
      })
  }, [isHistoryOpen, undoStack, allItems, storeItems])

  const handleSingleAction = async (
    mediaId: string,
    action: "keep" | "delete"
  ) => {
    await onBulkChangeDecisions([mediaId], action)
  }

  return (
    <>
      {/* Control Buttons Panel */}
      <div className="relative mx-auto flex h-16 w-full max-w-xl shrink-0 items-center justify-center px-4">
        {/* Fast undo — left */}
        <div className="absolute left-4">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="h-10 w-10 cursor-pointer rounded-full border-border bg-card text-foreground shadow-sm hover:bg-accent"
                onClick={onUndo}
                disabled={cullingUndoCount === 0}
              >
                <Undo2 className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              <ShortcutHint label="Undo" keys={["↓", "S", "Ctrl+Z", "Backspace"]} />
            </TooltipContent>
          </Tooltip>
        </div>

        {/* History Dialog Trigger — right */}
        <div className="absolute right-4 flex items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                className="h-10 w-10 cursor-pointer rounded-full border-border bg-card text-foreground shadow-sm hover:bg-accent"
                onClick={() => setIsHistoryOpen(true)}
                disabled={cullingUndoCount === 0}
              >
                <History className="h-4 w-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              <ShortcutHint label="History" keys={["H"]} />
            </TooltipContent>
          </Tooltip>

          <MediaCullingHistoryDialog
            isOpen={isHistoryOpen}
            onOpenChange={setIsHistoryOpen}
            items={historyItems}
            onBulkAction={onBulkChangeDecisions}
            onSingleAction={handleSingleAction}
          />
        </div>

        {/* Delete / Keep buttons — centered */}
        <div className="flex items-center gap-6">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                className="flex h-16 w-16 cursor-pointer items-center justify-center rounded-full border border-red-500/20 bg-red-500/10 text-red-600 shadow-md transition-colors duration-200 hover:bg-red-500/20 dark:border-red-500/30 dark:bg-red-950/30 dark:text-red-400 dark:hover:bg-red-900/45"
                onClick={onDelete}
                disabled={disabled}
              >
                <Trash2 className="h-6 w-6 fill-current" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              <ShortcutHint label="Delete" keys={["←", "A", "Del"]} />
            </TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                className="flex h-16 w-16 cursor-pointer items-center justify-center rounded-full border border-green-500/20 bg-green-500/10 text-green-600 shadow-md transition-colors duration-200 hover:bg-green-500/20 dark:border-green-500/30 dark:bg-green-950/30 dark:text-green-400 dark:hover:bg-green-900/45"
                onClick={onKeep}
                disabled={disabled}
              >
                <Bookmark className="h-6 w-6 fill-current" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="top">
              <ShortcutHint label="Keep" keys={["→", "D", "Enter"]} />
            </TooltipContent>
          </Tooltip>
        </div>
      </div>

      {/* Keyboard shortcuts & interaction hint */}
      <p className="shrink-0 text-center text-xs text-muted-foreground">
        Swipe or use{" "}
        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono font-bold">←</kbd>{" "}
        Delete ·{" "}
        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono font-bold">→</kbd>{" "}
        Keep ·{" "}
        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono font-bold">↑</kbd>{" "}
        Preview ·{" "}
        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono font-bold">↓</kbd>{" "}
        Undo ·{" "}
        <kbd className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono font-bold">H</kbd>{" "}
        History
      </p>
    </>
  )
}
