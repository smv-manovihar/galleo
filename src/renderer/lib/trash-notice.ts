import { useSettingsStore } from "../stores/settings-store"

/** What happens to removed files under the current setting, for confirmation screens. */
export function useTrashNotice(): string {
  return useSettingsStore((s) =>
    s.settings.folders.trashMode === "permanent"
      ? "Files are deleted permanently. This cannot be undone."
      : s.settings.folders.trashMode === "app-trash"
        ? "Files move to your app trash folder."
        : "Files move to system trash (recoverable)."
  )
}
