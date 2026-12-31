import React, { useState } from "react"
import { toast } from "sonner"
import { useSettingsStore } from "../../stores/settings-store"
import type { AppSettings } from "../../../shared/types/settings"
import { Card, CardContent } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { NativeSelect } from "@/components/ui/native-select"
import { Button } from "@/components/ui/button"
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

type TrashMode = AppSettings["folders"]["trashMode"]

export const TrashConfig: React.FC = () => {
  const settings = useSettingsStore((s) => s.settings)
  const saveSettings = useSettingsStore((s) => s.saveSettings)
  const [confirmPermanent, setConfirmPermanent] = useState(false)
  const { trashMode, appTrashPath } = settings.folders

  const save = (folders: Partial<AppSettings["folders"]>) =>
    saveSettings({ ...settings, folders: { ...settings.folders, ...folders } })

  const chooseAppTrash = async () => {
    const selected = await window.api.selectFolder()
    if (!selected) return
    const norm = (p: string) => `${p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}/`
    if (settings.folders.roots.some((r) => norm(selected).startsWith(norm(r.path)))) {
      toast.error("Choose a folder outside your library folders")
      return
    }
    await save({ trashMode: "app-trash", appTrashPath: selected })
  }

  const handleModeChange = (mode: TrashMode) => {
    if (mode === "permanent") setConfirmPermanent(true)
    else if (mode === "app-trash") void chooseAppTrash()
    else void save({ trashMode: mode })
  }

  return (
    <Card className="border-border/60 bg-card/50 shadow-xs py-0 gap-0">
      <CardContent className="space-y-2 p-4">
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="trash-mode" className="text-xs font-semibold text-foreground">
            Removed files go to
          </Label>
          <NativeSelect
            id="trash-mode"
            size="sm"
            value={trashMode}
            onChange={(e) => handleModeChange(e.target.value as TrashMode)}
          >
            <option value="recycle-bin">System trash</option>
            <option value="app-trash">A folder I choose</option>
            <option value="permanent">Nowhere (delete permanently)</option>
          </NativeSelect>
        </div>
        {trashMode === "app-trash" && (
          <div className="flex items-center justify-between gap-3">
            <span className="truncate text-xs text-muted-foreground" title={appTrashPath}>
              {appTrashPath}
            </span>
            <Button variant="outline" size="xs" onClick={chooseAppTrash}>
              Change
            </Button>
          </div>
        )}
      </CardContent>

      <AlertDialog open={confirmPermanent} onOpenChange={setConfirmPermanent}>
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-sm font-bold">Delete permanently?</AlertDialogTitle>
            <AlertDialogDescription className="text-xs">
              Removed photos and videos will not go to the trash and cannot be recovered.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="h-8 text-xs">Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              className="h-8 text-xs"
              onClick={() => void save({ trashMode: "permanent" })}
            >
              Delete permanently
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  )
}
