import type { Database } from "better-sqlite3"

/**
 * Some stored settings had no effect until now. Reset them, including
 * the two that had a control which did nothing, so an existing library keeps behaving as it did. Call inside a transaction.
 */
export function migrateUnusedSettings(db: Database): void {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'app_settings'").get() as
    | { value: string }
    | undefined
  if (!row) return
  let settings
  try {
    settings = JSON.parse(row.value)
  } catch {
    return // unreadable settings already fall back to the defaults
  }
  if (settings.scanning) {
    // Applying a stored limit now would drop files, and their review marks, from the library
    settings.scanning.includeSubfolders = true
    settings.scanning.maxDepth = 0
    settings.scanning.minFileSize = 0
    settings.scanning.maxFileSize = 0
  }
  if (settings.folders) settings.folders.trashMode = "recycle-bin"
  if (settings.organization) settings.organization.conflictResolution = "rename"
  if (settings.ui) settings.ui.reviewOrder = "similarity"
  db.prepare("UPDATE settings SET value = ? WHERE key = 'app_settings'").run(JSON.stringify(settings))
}
