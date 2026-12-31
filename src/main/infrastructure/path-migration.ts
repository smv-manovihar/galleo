import type { Database } from "better-sqlite3"
import { mediaIdForPath } from "../core/media-id"
import { toCanonicalPath } from "../../shared/paths"

/** Moves a media row and everything that references it to a new id. Call inside a transaction. */
export function rekeyMedia(db: Database, oldId: string, newId: string): void {
  if (oldId === newId) return
  // Child rows point at the old id until the last statement has run
  db.exec("PRAGMA defer_foreign_keys = ON")
  db.prepare("UPDATE media_items SET id = ? WHERE id = ?").run(newId, oldId)
  for (const table of [
    "session_decisions",
    "undo_actions",
    "media_embeddings",
    "video_frame_embeddings",
  ]) {
    db.prepare(`UPDATE OR REPLACE ${table} SET media_id = ? WHERE media_id = ?`).run(newId, oldId)
  }
}

interface Row {
  id: string
  path: string
  date_added: string
  date_modified: string | null
  hash: string | null
  exact_hash: string | null
  blur_score: number | null
  review_state: string | null
  reviewed_at: string | null
  orientation: number | null
}

// When two rows of one file disagree, the decision that cannot lose the file wins
const DECISION_RANK: Record<string, number> = { keep: 3, skipped: 2, delete: 1 }
const rankOf = (decision: string | null | undefined) => DECISION_RANK[decision ?? ""] ?? 0

function mergeSessionDecisions(db: Database, survivorId: string, ids: string[]): void {
  const marks = ids.map(() => "?").join(",")
  const rows = db
    .prepare(`SELECT session_id, decision FROM session_decisions WHERE media_id IN (${marks})`)
    .all(...ids) as { session_id: string; decision: string }[]

  const best = new Map<string, string>()
  for (const row of rows) {
    const current = best.get(row.session_id)
    if (!current || rankOf(row.decision) > rankOf(current)) best.set(row.session_id, row.decision)
  }

  db.prepare(`DELETE FROM session_decisions WHERE media_id IN (${marks})`).run(...ids)
  const insert = db.prepare(
    "INSERT INTO session_decisions (session_id, media_id, decision) VALUES (?, ?, ?)"
  )
  for (const [sessionId, decision] of best) insert.run(sessionId, survivorId, decision)
  db.prepare(`UPDATE undo_actions SET media_id = ? WHERE media_id IN (${marks})`).run(survivorId, ...ids)
}

/**
 * Rewrites stored paths to forward slashes and ids to the hash of that path. Rows that turn out to
 * describe the same file are merged into one, keeping the review decision. Call inside a transaction.
 */
export function migrateCanonicalPaths(db: Database, caseInsensitive: boolean): void {
  const rows = db
    .prepare(
      `SELECT id, path, date_added, date_modified, hash, exact_hash, blur_score,
              review_state, reviewed_at, orientation
       FROM media_items`
    )
    .all() as Row[]

  const files = new Map<string, Row[]>()
  for (const row of rows) {
    const canonical = toCanonicalPath(row.path)
    const key = caseInsensitive ? canonical.toLowerCase() : canonical
    const group = files.get(key)
    if (group) group.push(row)
    else files.set(key, [row])
  }

  let merged = false
  for (const group of files.values()) {
    const isCanonical = (row: Row) =>
      row.path === toCanonicalPath(row.path) && row.id === mediaIdForPath(row.path)
    if (group.length === 1 && isCanonical(group[0])) continue

    const survivor =
      group.find(isCanonical) ??
      group.find((row) => row.path === toCanonicalPath(row.path)) ??
      group[0]

    if (group.length > 1) {
      merged = true
      mergeSessionDecisions(db, survivor.id, group.map((row) => row.id))

      const decided = group.reduce((a, b) => (rankOf(b.review_state) > rankOf(a.review_state) ? b : a), survivor)
      const fill = <K extends keyof Row>(key: K) =>
        survivor[key] ?? group.find((row) => row[key] !== null)?.[key] ?? null

      for (const loser of group) {
        if (loser === survivor) continue
        db.prepare(
          "UPDATE OR IGNORE media_embeddings SET media_id = ? WHERE media_id = ?"
        ).run(survivor.id, loser.id)
        db.prepare("DELETE FROM media_items WHERE id = ?").run(loser.id)
      }

      db.prepare(
        `UPDATE media_items
         SET review_state = ?, reviewed_at = ?, orientation = ?, date_added = ?, hash = ?, exact_hash = ?
         WHERE id = ?`
      ).run(
        decided.review_state ?? "pending",
        decided.reviewed_at,
        survivor.orientation || group.find((row) => row.orientation)?.orientation || 0,
        group.map((row) => row.date_added).sort()[0],
        fill("hash"),
        fill("exact_hash"),
        survivor.id
      )
    }

    const canonical = toCanonicalPath(survivor.path)
    const newId = mediaIdForPath(canonical)
    // On case-sensitive file systems two different files can share an id; leave the second as it is
    const taken = db.prepare("SELECT 1 FROM media_items WHERE id = ? AND id <> ?").get(newId, survivor.id)
    db.prepare("UPDATE media_items SET path = ? WHERE id = ?").run(canonical, survivor.id)
    if (!taken) rekeyMedia(db, survivor.id, newId)
  }

  if (merged) {
    // A file that was grouped only with its own second row is no longer a duplicate
    db.exec(`
      UPDATE media_items
      SET duplicate_group_id = NULL, is_duplicate = 0, is_best_in_duplicate_group = 0
      WHERE duplicate_group_id IN (
        SELECT duplicate_group_id FROM media_items
        WHERE duplicate_group_id IS NOT NULL
        GROUP BY duplicate_group_id HAVING COUNT(*) < 2
      )
    `)
  }
}
