import React, { useState } from "react"
import { useSettingsStore } from "../../stores/settings-store"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card"
import { Switch } from "@/components/ui/switch"
import { Plus, Trash2, Folder, FolderSync } from "lucide-react"
import { Label } from "@/components/ui/label"
import { toast } from "sonner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import {
  Tooltip,
  TooltipTrigger,
  TooltipContent,
} from "@/components/ui/tooltip"
import { TrashConfig } from "./TrashConfig"

export const FolderConfig: React.FC = () => {
  const settings = useSettingsStore((s) => s.settings)
  const addRootFolder = useSettingsStore((s) => s.addRootFolder)
  const removeRootFolder = useSettingsStore((s) => s.removeRootFolder)
  const toggleRootFolder = useSettingsStore((s) => s.toggleRootFolder)
  const [folderToDelete, setFolderToDelete] = useState<string | null>(null)

  const handleAddFolder = async () => {
    try {
      const selected = await window.api.selectFolder()
      if (selected) {
        const added = await addRootFolder(selected)
        if (added) {
          const folderName = selected.split(/[\\/]/).pop() || selected
          toast.success("Folder registered successfully", {
            description: `${folderName} added to scan directories.`,
          })
        } else {
          toast.error("Failed to add folder", {
            description: "The folder may already be registered or is invalid.",
          })
        }
      }
    } catch (e) {
      console.error("Add root folder selection failed:", e)
      toast.error("Failed to register folder")
    }
  }

  return (
    <div className="space-y-4 font-sans text-xs select-none">
      <Card className="border-border/60 bg-card/50 shadow-xs py-0 gap-0">
        <CardHeader className="border-b border-border/40 px-4 py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <FolderSync className="size-4 text-primary" />
              Scanned Roots
            </CardTitle>
            <CardDescription className="text-xs text-muted-foreground">
              Manage scanned folders. Disabled folders are skipped during scans.
            </CardDescription>
          </div>
          <Button
            size="sm"
            className="h-8 w-full shrink-0 cursor-pointer gap-2 rounded-lg text-xs font-medium sm:w-auto"
            onClick={handleAddFolder}
          >
            <Plus className="size-4" />
            Add Root Folder
          </Button>
        </CardHeader>
        <CardContent className="space-y-4 p-4">
          {settings.folders.roots.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border py-6 text-center text-muted-foreground">
              No root directories added yet. Click "Add Root Folder" to start.
            </div>
          ) : (
            settings.folders.roots.map((root) => (
              <div
                key={root.path}
                className="flex min-w-0 flex-col justify-between gap-3 rounded-lg border border-border bg-muted/10 p-3 transition-colors hover:bg-muted/20 sm:flex-row sm:items-center"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <Folder className="h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <span className="block truncate font-semibold text-foreground">
                      {root.label || root.path.split(/[\\/]/).pop()}
                    </span>
                    <span
                      className="block truncate text-xs text-muted-foreground"
                      title={root.path}
                    >
                      {root.path}
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-4 border-t border-border/50 pt-3 sm:justify-end sm:border-none sm:pt-0">
                  <div className="flex items-center gap-2">
                    <Switch
                      id={`toggle-${root.path}`}
                      checked={root.enabled}
                      onCheckedChange={async (val: boolean) => {
                        await toggleRootFolder(root.path, val)
                        const folderName =
                          root.path.split(/[\\/]/).pop() || root.path
                        toast.success(
                          val ? "Scan folder enabled" : "Scan folder disabled",
                          {
                            description: `${folderName} will be ${val ? "included" : "ignored"} during scans.`,
                          }
                        )
                      }}
                    />
                    <Label
                      htmlFor={`toggle-${root.path}`}
                      className="cursor-pointer text-xs font-medium text-muted-foreground select-none"
                    >
                      Enabled
                    </Label>
                  </div>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-9 w-9 shrink-0 cursor-pointer text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setFolderToDelete(root.path)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="left">Remove Folder</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <TrashConfig />

      {/* Confirmation Alert Dialog */}
      <AlertDialog
        open={!!folderToDelete}
        onOpenChange={(open) => !open && setFolderToDelete(null)}
      >
        <AlertDialogContent className="max-w-sm border border-border bg-card/95 p-5 font-sans text-foreground backdrop-blur-md outline-none">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-base font-bold text-foreground">
              Remove Folder from Galleo
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-1 text-xs leading-normal text-muted-foreground">
              This removes{" "}
              <span className="font-semibold break-all text-foreground">
                {folderToDelete}
              </span>{" "}
              from Galleo.{" "}
              <span className="font-semibold text-foreground">
                Your actual files are completely safe.
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-4 gap-2">
            <AlertDialogCancel
              variant="outline"
              size="sm"
              className="h-8 cursor-pointer text-xs font-semibold"
              onClick={() => setFolderToDelete(null)}
            >
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              size="sm"
              className="h-8 cursor-pointer text-xs font-semibold"
              onClick={async () => {
                if (folderToDelete) {
                  const folderName =
                    folderToDelete.split(/[\\/]/).pop() || folderToDelete
                  await removeRootFolder(folderToDelete)
                  toast.success("Folder removed successfully", {
                    description: `${folderName} removed from scan directories.`,
                  })
                  setFolderToDelete(null)
                }
              }}
            >
              Remove Folder
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
