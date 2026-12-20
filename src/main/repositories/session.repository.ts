import type { Database } from "better-sqlite3"
import type {
  SessionCheckpoint,
  UndoableAction,
} from "../../shared/types/session"
import { initDatabase } from "../infrastructure/database"

function normalizeFolderPath(folderPath: string): string {
  return folderPath.replace(/\\/g, "/").toLowerCase().replace(/\/+$/, "")
}

/** What the last save wrote for a session, so the next save can write only what changed */
interface WrittenSession {
  decisions: Map<string, string>
  undo: Map<string, string>
}

const writtenSessions = new Map<string, WrittenSession>()

/** The fields of an undo action that can change after it is created (bulk decision changes) */
function undoSignature(action: UndoableAction): string {
  return `${action.type}|${action.newState.reviewState ?? ""}|${action.newState.source ?? ""}|${action.newState.batchId ?? ""}`
}

function snapshotSession(cp: SessionCheckpoint): WrittenSession {
  return {
    decisions: new Map(Object.entries(cp.decisions)),
    undo: new Map(cp.undoStack.map((action) => [action.id, undoSignature(action)])),
  }
}

export class SessionRepository {
  private getDb(): Database {
    return initDatabase()
  }

  /**
   * Saves a review session checkpoint including decisions and undo history.
   * After the first save of a session only the rows that changed are written, so the cost of a
   * save follows the size of the change instead of the size of the session.
   */
  public saveCheckpoint(checkpoint: SessionCheckpoint): void {
    const db = this.getDb()
    const folderNorm = normalizeFolderPath(checkpoint.folderPath)

    const findOldSession = db.prepare(
      "SELECT session_id FROM sessions WHERE LOWER(folder_path) = ?"
    )

    const insertSession = db.prepare(`
      INSERT INTO sessions (session_id, folder_path, total_files, current_index, saved_at)
      VALUES ($sessionId, $folderPath, $totalFiles, $currentIndex, $savedAt)
      ON CONFLICT(folder_path) DO UPDATE SET
        session_id = excluded.session_id,
        total_files = excluded.total_files,
        current_index = excluded.current_index,
        saved_at = excluded.saved_at
    `)

    const clearDecisions = db.prepare(
      "DELETE FROM session_decisions WHERE session_id = ?"
    )

    const clearUndo = db.prepare(
      "DELETE FROM undo_actions WHERE session_id = ?"
    )

    const transaction = db.transaction((cp: SessionCheckpoint) => {
      const oldRow = findOldSession.get(folderNorm) as
        | { session_id: string }
        | undefined

      if (oldRow && oldRow.session_id !== cp.sessionId) {
        clearDecisions.run(oldRow.session_id)
        clearUndo.run(oldRow.session_id)
        writtenSessions.delete(oldRow.session_id)
      }

      // 1. Upsert core session record
      insertSession.run({
        sessionId: cp.sessionId,
        folderPath: folderNorm,
        totalFiles: cp.totalFiles,
        currentIndex: cp.currentIndex,
        savedAt: cp.savedAt,
      })

      const written = writtenSessions.get(cp.sessionId)
      if (written && this.storedRowsMatch(db, cp.sessionId, written)) {
        this.writeChangedRows(db, cp, written)
        return
      }

      // 2. Clear old decisions for this session & insert active ones in chunked batches
      clearDecisions.run(cp.sessionId)
      const decisionEntries = Object.entries(cp.decisions)
      if (decisionEntries.length > 0) {
        const chunkSize = 250
        for (let i = 0; i < decisionEntries.length; i += chunkSize) {
          const chunk = decisionEntries.slice(i, i + chunkSize)
          const placeholders = chunk.map(() => "(?, ?, ?)").join(", ")
          const stmt = db.prepare(`
            INSERT INTO session_decisions (session_id, media_id, decision)
            VALUES ${placeholders}
          `)
          const params: string[] = []
          for (const [mediaId, decision] of chunk) {
            params.push(cp.sessionId, mediaId, decision)
          }
          stmt.run(...params)
        }
      }

      // 3. Clear old undo stack items for this session & insert active ones in chunked batches
      clearUndo.run(cp.sessionId)
      if (cp.undoStack.length > 0) {
        const undoChunkSize = 100
        for (let i = 0; i < cp.undoStack.length; i += undoChunkSize) {
          const chunk = cp.undoStack.slice(i, i + undoChunkSize)
          const placeholders = chunk.map(() => "(?, ?, ?, ?, ?, ?, ?)").join(", ")
          const stmt = db.prepare(`
            INSERT INTO undo_actions (id, session_id, media_id, type, timestamp, previous_state, new_state)
            VALUES ${placeholders}
          `)
          const params: (string | number)[] = []
          for (const undo of chunk) {
            params.push(
              undo.id,
              cp.sessionId,
              undo.mediaId,
              undo.type,
              undo.timestamp,
              JSON.stringify(undo.previousState),
              JSON.stringify(undo.newState)
            )
          }
          stmt.run(...params)
        }
      }
    })

    transaction(checkpoint)
    writtenSessions.set(checkpoint.sessionId, snapshotSession(checkpoint))
  }

  /**
   * Other code deletes session rows in bulk (library reset, orphan cleanup). If the stored row
   * counts no longer match what was last written, the next save falls back to a full rewrite.
   */
  private storedRowsMatch(db: Database, sessionId: string, written: WrittenSession): boolean {
    const decisions = db
      .prepare("SELECT COUNT(*) AS n FROM session_decisions WHERE session_id = ?")
      .get(sessionId) as { n: number }
    const undo = db
      .prepare("SELECT COUNT(*) AS n FROM undo_actions WHERE session_id = ?")
      .get(sessionId) as { n: number }
    return decisions.n === written.decisions.size && undo.n === written.undo.size
  }

  private writeChangedRows(db: Database, cp: SessionCheckpoint, written: WrittenSession): void {
    const upsertDecision = db.prepare(
      "INSERT OR REPLACE INTO session_decisions (session_id, media_id, decision) VALUES (?, ?, ?)"
    )
    const deleteDecision = db.prepare(
      "DELETE FROM session_decisions WHERE session_id = ? AND media_id = ?"
    )
    const upsertUndo = db.prepare(`
      INSERT OR REPLACE INTO undo_actions (id, session_id, media_id, type, timestamp, previous_state, new_state)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    const deleteUndo = db.prepare("DELETE FROM undo_actions WHERE id = ?")

    for (const [mediaId, decision] of Object.entries(cp.decisions)) {
      if (written.decisions.get(mediaId) !== decision) {
        upsertDecision.run(cp.sessionId, mediaId, decision)
      }
    }
    for (const mediaId of written.decisions.keys()) {
      if (!Object.hasOwn(cp.decisions, mediaId)) {
        deleteDecision.run(cp.sessionId, mediaId)
      }
    }

    const currentUndoIds = new Set<string>()
    for (const action of cp.undoStack) {
      currentUndoIds.add(action.id)
      if (written.undo.get(action.id) !== undoSignature(action)) {
        upsertUndo.run(
          action.id,
          cp.sessionId,
          action.mediaId,
          action.type,
          action.timestamp,
          JSON.stringify(action.previousState),
          JSON.stringify(action.newState)
        )
      }
    }
    for (const id of written.undo.keys()) {
      if (!currentUndoIds.has(id)) {
        deleteUndo.run(id)
      }
    }
  }

  /**
   * Retrieves a review session checkpoint if one exists for the target folder path.
   */
  public getCheckpoint(folderPath: string): SessionCheckpoint | null {
    const db = this.getDb()
    const folderNorm = normalizeFolderPath(folderPath)

    const sessionStmt = db.prepare(
      "SELECT * FROM sessions WHERE LOWER(folder_path) = ?"
    )
    const sessionRow = sessionStmt.get(folderNorm) as
      | {
          session_id: string
          folder_path: string
          total_files: number
          current_index: number
          saved_at: string
        }
      | undefined

    if (!sessionRow) {
      return null
    }

    const sessionId = sessionRow.session_id

    // Retrieve Decisions
    const decisionsStmt = db.prepare(
      "SELECT media_id, decision FROM session_decisions WHERE session_id = ?"
    )
    const decisionRows = decisionsStmt.all(sessionId) as {
      media_id: string
      decision: string
    }[]
    const decisions: Record<string, "keep" | "delete" | "skipped"> = {}
    for (const row of decisionRows) {
      decisions[row.media_id] = row.decision as "keep" | "delete" | "skipped"
    }

    // Retrieve Undo Stack (ordered by timestamp asc)
    const undoStmt = db.prepare(
      "SELECT * FROM undo_actions WHERE session_id = ? ORDER BY timestamp ASC"
    )
    const undoRows = undoStmt.all(sessionId) as {
      id: string
      type: UndoableAction["type"]
      media_id: string
      timestamp: number
      previous_state: string
      new_state: string
    }[]
    const undoStack: UndoableAction[] = undoRows.map((row) => ({
      id: row.id,
      type: row.type,
      mediaId: row.media_id,
      timestamp: row.timestamp,
      previousState: JSON.parse(row.previous_state),
      newState: JSON.parse(row.new_state),
    }))

    return {
      sessionId,
      folderPath: sessionRow.folder_path,
      totalFiles: sessionRow.total_files,
      currentIndex: sessionRow.current_index,
      decisions,
      undoStack,
      savedAt: sessionRow.saved_at,
    }
  }

  /**
   * Deletes session checkpoint metadata when review is committed or cleared.
   */
  public clearCheckpoint(folderPath: string): void {
    writtenSessions.clear()
    const db = this.getDb()
    const folderNorm = normalizeFolderPath(folderPath)

    // Find session_id first to let foreign keys cascade delete decisions & undo actions
    const sessionStmt = db.prepare(
      "SELECT session_id FROM sessions WHERE LOWER(folder_path) = ?"
    )
    const sessionRow = sessionStmt.get(folderNorm) as
      | { session_id: string }
      | undefined

    if (sessionRow) {
      const deleteSession = db.prepare(
        "DELETE FROM sessions WHERE session_id = ?"
      )
      deleteSession.run(sessionRow.session_id)
    }
  }
}
