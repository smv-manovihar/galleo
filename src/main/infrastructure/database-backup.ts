import fs from "fs"
import type { Database } from "better-sqlite3"

export const BACKUP_SUFFIX = ".before-v8.bak"

/**
 * Keeps one copy of an existing database from before its rows are rewritten.
 * Returns false when there should be a copy and it could not be made.
 */
export function backupBeforePathMigration(db: Database, dbPath: string): boolean {
  const backupPath = `${dbPath}${BACKUP_SUFFIX}`
  const tempPath = `${backupPath}.tmp`
  try {
    // A new database has nothing to keep; an earlier copy is older than anything we could write now
    const hasData = db
      .prepare("SELECT 1 FROM settings UNION ALL SELECT 1 FROM media_items LIMIT 1")
      .get()
    if (!hasData || fs.existsSync(backupPath)) return true

    fs.rmSync(tempPath, { force: true })
    // VACUUM INTO reads through the WAL and writes a single consistent file
    db.exec(`VACUUM INTO '${tempPath.replace(/'/g, "''")}'`)
    fs.renameSync(tempPath, backupPath)
    return true
  } catch (e) {
    console.error("Database backup failed:", e)
    try {
      fs.rmSync(tempPath, { force: true })
    } catch {
      // the next attempt reports it again
    }
    return false
  }
}
