import { describe, it, expect, beforeEach, vi } from "vitest"
import type {
  SessionCheckpoint,
  UndoableAction,
} from "../../../shared/types/session"

// In-memory data store for mocking better-sqlite3 behavior without native binary dependencies
interface MockSessionRow {
  session_id: string
  folder_path: string
  total_files: number
  current_index: number
  saved_at: string
}

interface MockDecisionRow {
  session_id: string
  media_id: string
  decision: string
}

interface MockUndoRow {
  id: string
  session_id: string
  media_id: string
  type: string
  timestamp: number
  previous_state: string
  new_state: string
}

const mockSessions = new Map<string, MockSessionRow>()
const mockDecisions: MockDecisionRow[] = []
const mockUndoActions: MockUndoRow[] = []
// Rows written by the incremental save path, to assert unchanged rows are left alone
const mockRowWrites: string[] = []

vi.mock("../../infrastructure/database", () => ({
  initDatabase: () => ({
    prepare: (sql: string) => {
      const normalizedSql = sql.trim().replace(/\s+/g, " ")

      if (normalizedSql.includes("SELECT COUNT(*) AS n FROM session_decisions WHERE session_id = ?")) {
        return { get: (sessionId: string) => ({ n: mockDecisions.filter((d) => d.session_id === sessionId).length }) }
      }

      if (normalizedSql.includes("SELECT COUNT(*) AS n FROM undo_actions WHERE session_id = ?")) {
        return { get: (sessionId: string) => ({ n: mockUndoActions.filter((u) => u.session_id === sessionId).length }) }
      }

      if (normalizedSql.includes("INSERT OR REPLACE INTO session_decisions")) {
        return {
          run: (sessionId: string, mediaId: string, decision: string) => {
            mockRowWrites.push(`decision:${mediaId}`)
            const existing = mockDecisions.find((d) => d.session_id === sessionId && d.media_id === mediaId)
            if (existing) existing.decision = decision
            else mockDecisions.push({ session_id: sessionId, media_id: mediaId, decision })
          },
        }
      }

      if (normalizedSql.includes("DELETE FROM session_decisions WHERE session_id = ? AND media_id = ?")) {
        return {
          run: (sessionId: string, mediaId: string) => {
            mockRowWrites.push(`decision-delete:${mediaId}`)
            const idx = mockDecisions.findIndex((d) => d.session_id === sessionId && d.media_id === mediaId)
            if (idx >= 0) mockDecisions.splice(idx, 1)
          },
        }
      }

      if (normalizedSql.includes("INSERT OR REPLACE INTO undo_actions")) {
        return {
          run: (...args: (string | number)[]) => {
            const row: MockUndoRow = {
              id: String(args[0]),
              session_id: String(args[1]),
              media_id: String(args[2]),
              type: String(args[3]),
              timestamp: Number(args[4]),
              previous_state: String(args[5]),
              new_state: String(args[6]),
            }
            mockRowWrites.push(`undo:${row.id}`)
            const idx = mockUndoActions.findIndex((u) => u.id === row.id)
            if (idx >= 0) mockUndoActions[idx] = row
            else mockUndoActions.push(row)
          },
        }
      }

      if (normalizedSql.includes("DELETE FROM undo_actions WHERE id = ?")) {
        return {
          run: (id: string) => {
            mockRowWrites.push(`undo-delete:${id}`)
            const idx = mockUndoActions.findIndex((u) => u.id === id)
            if (idx >= 0) mockUndoActions.splice(idx, 1)
          },
        }
      }

      if (normalizedSql.includes("SELECT session_id FROM sessions WHERE LOWER(folder_path) = ?")) {
        return {
          get: (folderNorm: string) => {
            for (const s of mockSessions.values()) {
              if (s.folder_path.toLowerCase() === folderNorm.toLowerCase()) {
                return { session_id: s.session_id }
              }
            }
            return undefined
          },
        }
      }

      if (normalizedSql.includes("INSERT INTO sessions")) {
        return {
          run: (params: {
            sessionId: string
            folderPath: string
            totalFiles: number
            currentIndex: number
            savedAt: string
          }) => {
            mockSessions.set(params.folderPath.toLowerCase(), {
              session_id: params.sessionId,
              folder_path: params.folderPath,
              total_files: params.totalFiles,
              current_index: params.currentIndex,
              saved_at: params.savedAt,
            })
          },
        }
      }

      if (normalizedSql.includes("DELETE FROM session_decisions WHERE session_id = ?")) {
        return {
          run: (sessionId: string) => {
            for (let i = mockDecisions.length - 1; i >= 0; i--) {
              if (mockDecisions[i].session_id === sessionId) {
                mockDecisions.splice(i, 1)
              }
            }
          },
        }
      }

      if (normalizedSql.includes("DELETE FROM undo_actions WHERE session_id = ?")) {
        return {
          run: (sessionId: string) => {
            for (let i = mockUndoActions.length - 1; i >= 0; i--) {
              if (mockUndoActions[i].session_id === sessionId) {
                mockUndoActions.splice(i, 1)
              }
            }
          },
        }
      }

      if (normalizedSql.includes("INSERT INTO session_decisions")) {
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          run: (...args: any[]) => {
            if (args.length === 1 && typeof args[0] === "object") {
              const params = args[0]
              mockDecisions.push({
                session_id: params.sessionId,
                media_id: params.mediaId,
                decision: params.decision,
              })
            } else {
              for (let i = 0; i < args.length; i += 3) {
                mockDecisions.push({
                  session_id: String(args[i]),
                  media_id: String(args[i + 1]),
                  decision: String(args[i + 2]),
                })
              }
            }
          },
        }
      }

      if (normalizedSql.includes("INSERT INTO undo_actions")) {
        return {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          run: (...args: any[]) => {
            if (args.length === 1 && typeof args[0] === "object") {
              const params = args[0]
              mockUndoActions.push({
                id: params.id,
                session_id: params.sessionId,
                media_id: params.mediaId,
                type: params.type,
                timestamp: params.timestamp,
                previous_state: params.previousState,
                new_state: params.newState,
              })
            } else {
              for (let i = 0; i < args.length; i += 7) {
                mockUndoActions.push({
                  id: String(args[i]),
                  session_id: String(args[i + 1]),
                  media_id: String(args[i + 2]),
                  type: String(args[i + 3]),
                  timestamp: Number(args[i + 4]),
                  previous_state: String(args[i + 5]),
                  new_state: String(args[i + 6]),
                })
              }
            }
          },
        }
      }

      if (normalizedSql.includes("SELECT * FROM sessions WHERE LOWER(folder_path) = ?")) {
        return {
          get: (folderNorm: string) => {
            return mockSessions.get(folderNorm.toLowerCase())
          },
        }
      }

      if (normalizedSql.includes("SELECT media_id, decision FROM session_decisions WHERE session_id = ?")) {
        return {
          all: (sessionId: string) => {
            return mockDecisions.filter((d) => d.session_id === sessionId)
          },
        }
      }

      if (normalizedSql.includes("SELECT * FROM undo_actions WHERE session_id = ? ORDER BY timestamp ASC")) {
        return {
          all: (sessionId: string) => {
            return mockUndoActions
              .filter((u) => u.session_id === sessionId)
              .sort((a, b) => a.timestamp - b.timestamp)
          },
        }
      }

      if (normalizedSql.includes("DELETE FROM sessions WHERE session_id = ?")) {
        return {
          run: (sessionId: string) => {
            for (const [key, s] of mockSessions.entries()) {
              if (s.session_id === sessionId) {
                mockSessions.delete(key)
              }
            }
            for (let i = mockDecisions.length - 1; i >= 0; i--) {
              if (mockDecisions[i].session_id === sessionId) {
                mockDecisions.splice(i, 1)
              }
            }
            for (let i = mockUndoActions.length - 1; i >= 0; i--) {
              if (mockUndoActions[i].session_id === sessionId) {
                mockUndoActions.splice(i, 1)
              }
            }
          },
        }
      }

      throw new Error(`Unhandled SQL in mock: ${sql}`)
    },
    transaction: (fn: (...args: unknown[]) => unknown) => (...args: unknown[]) => fn(...args),
  }),
}))

import { SessionRepository } from "../session.repository"

describe("SessionRepository Checkpoint & Undo Stack Persistence", () => {
  const repo = new SessionRepository()
  const testFolder = "d:/test_photos/vacation"

  beforeEach(() => {
    mockSessions.clear()
    mockDecisions.length = 0
    mockUndoActions.length = 0
    mockRowWrites.length = 0
  })

  const action = (id: string, mediaId: string, reviewState: "keep" | "delete", timestamp: number): UndoableAction => ({
    id,
    type: reviewState === "keep" ? "mark-keep" : "mark-delete",
    mediaId,
    timestamp,
    previousState: { reviewState: "pending" },
    newState: { reviewState, source: "culling" },
  })

  it("after the first save, writes only the decision and undo rows that changed", () => {
    const base: SessionCheckpoint = {
      sessionId: "session_incremental",
      folderPath: testFolder,
      totalFiles: 10,
      currentIndex: 3,
      decisions: { a: "keep", b: "delete", c: "keep" },
      undoStack: [action("u1", "a", "keep", 1), action("u2", "b", "delete", 2), action("u3", "c", "keep", 3)],
      savedAt: new Date().toISOString(),
    }
    repo.saveCheckpoint(base)
    mockRowWrites.length = 0

    const next: SessionCheckpoint = {
      ...base,
      currentIndex: 3,
      // b undone, c flipped by a bulk change, d decided
      decisions: { a: "keep", c: "delete", d: "delete" },
      undoStack: [
        action("u1", "a", "keep", 1),
        { ...action("u3", "c", "delete", 3), previousState: { reviewState: "pending" } },
        action("u4", "d", "delete", 4),
      ],
    }
    repo.saveCheckpoint(next)

    expect(mockRowWrites.sort()).toEqual(
      ["decision-delete:b", "decision:c", "decision:d", "undo-delete:u2", "undo:u3", "undo:u4"].sort()
    )
    const loaded = repo.getCheckpoint(testFolder)
    expect(loaded?.decisions).toEqual(next.decisions)
    expect(loaded?.undoStack).toEqual(next.undoStack)
  })

  it("falls back to a full rewrite when session rows were deleted elsewhere", () => {
    const cp: SessionCheckpoint = {
      sessionId: "session_external_delete",
      folderPath: testFolder,
      totalFiles: 2,
      currentIndex: 2,
      decisions: { a: "keep", b: "delete" },
      undoStack: [action("u1", "a", "keep", 1), action("u2", "b", "delete", 2)],
      savedAt: new Date().toISOString(),
    }
    repo.saveCheckpoint(cp)

    // e.g. orphan cleanup after files were trashed
    mockDecisions.length = 0
    mockUndoActions.length = 0
    repo.saveCheckpoint(cp)

    const loaded = repo.getCheckpoint(testFolder)
    expect(loaded?.decisions).toEqual(cp.decisions)
    expect(loaded?.undoStack).toEqual(cp.undoStack)
  })

  it("persists and retrieves a session checkpoint with full multi-source undoStack", () => {
    const undoStack: UndoableAction[] = [
      {
        id: "action_1",
        type: "mark-delete",
        mediaId: "item_101",
        timestamp: 1000,
        previousState: { reviewState: "pending" },
        newState: { reviewState: "delete", source: "culling" },
      },
      {
        id: "action_2",
        type: "mark-keep",
        mediaId: "item_102",
        timestamp: 2000,
        previousState: { reviewState: "pending" },
        newState: {
          reviewState: "keep",
          source: "duplicates",
          batchId: "batch_dup_1",
        },
      },
      {
        id: "action_3",
        type: "mark-delete",
        mediaId: "item_103",
        timestamp: 3000,
        previousState: { reviewState: "keep" },
        newState: { reviewState: "delete", source: "browse" },
      },
    ]

    const checkpoint: SessionCheckpoint = {
      sessionId: "session_test_123",
      folderPath: testFolder,
      totalFiles: 25,
      currentIndex: 5,
      decisions: {
        item_101: "delete",
        item_102: "keep",
        item_103: "delete",
      },
      undoStack,
      savedAt: new Date().toISOString(),
    }

    repo.saveCheckpoint(checkpoint)

    const loaded = repo.getCheckpoint(testFolder)
    expect(loaded).not.toBeNull()
    expect(loaded?.sessionId).toBe("session_test_123")
    expect(loaded?.totalFiles).toBe(25)
    expect(loaded?.currentIndex).toBe(5)
    expect(loaded?.decisions).toEqual({
      item_101: "delete",
      item_102: "keep",
      item_103: "delete",
    })

    // Verify undoStack restored accurately in chronological order
    expect(loaded?.undoStack.length).toBe(3)
    expect(loaded?.undoStack[0]).toEqual(undoStack[0])
    expect(loaded?.undoStack[1]).toEqual(undoStack[1])
    expect(loaded?.undoStack[2]).toEqual(undoStack[2])
    expect(loaded?.undoStack[1].newState.source).toBe("duplicates")
    expect(loaded?.undoStack[1].newState.batchId).toBe("batch_dup_1")
  })

  it("handles case-insensitive and slash-variant folder paths seamlessly", () => {
    const windowsFolder = "D:\\Test_Photos\\Vacation"
    const unixFolder = "d:/test_photos/vacation/"

    const checkpoint: SessionCheckpoint = {
      sessionId: "session_case_test",
      folderPath: windowsFolder,
      totalFiles: 10,
      currentIndex: 1,
      decisions: { item_1: "keep" },
      undoStack: [
        {
          id: "act_case_1",
          type: "mark-keep",
          mediaId: "item_1",
          timestamp: 1000,
          previousState: { reviewState: "pending" },
          newState: { reviewState: "keep", source: "duplicates" },
        },
      ],
      savedAt: new Date().toISOString(),
    }

    repo.saveCheckpoint(checkpoint)

    // Lookup with lowercased unix variant
    const loaded = repo.getCheckpoint(unixFolder)
    expect(loaded).not.toBeNull()
    expect(loaded?.sessionId).toBe("session_case_test")
    expect(loaded?.decisions.item_1).toBe("keep")
    expect(loaded?.undoStack.length).toBe(1)
    expect(loaded?.undoStack[0].mediaId).toBe("item_1")

    // Clear using unix variant and verify deletion
    repo.clearCheckpoint(unixFolder)
    expect(repo.getCheckpoint(windowsFolder)).toBeNull()
  })

  it("updates existing checkpoints cleanly without leaving orphaned records", () => {
    const checkpoint1: SessionCheckpoint = {
      sessionId: "session_old",
      folderPath: testFolder,
      totalFiles: 10,
      currentIndex: 1,
      decisions: { item_old: "delete" },
      undoStack: [
        {
          id: "act_old",
          type: "mark-delete",
          mediaId: "item_old",
          timestamp: 500,
          previousState: { reviewState: "pending" },
          newState: { reviewState: "delete", source: "culling" },
        },
      ],
      savedAt: new Date().toISOString(),
    }

    repo.saveCheckpoint(checkpoint1)

    // Save updated checkpoint for same folder with new sessionId
    const checkpoint2: SessionCheckpoint = {
      sessionId: "session_new",
      folderPath: testFolder,
      totalFiles: 10,
      currentIndex: 2,
      decisions: { item_new: "keep" },
      undoStack: [
        {
          id: "act_new",
          type: "mark-keep",
          mediaId: "item_new",
          timestamp: 600,
          previousState: { reviewState: "pending" },
          newState: { reviewState: "keep", source: "culling" },
        },
      ],
      savedAt: new Date().toISOString(),
    }

    repo.saveCheckpoint(checkpoint2)

    const loaded = repo.getCheckpoint(testFolder)
    expect(loaded?.sessionId).toBe("session_new")
    expect(loaded?.decisions).toEqual({ item_new: "keep" })
    expect(loaded?.undoStack.length).toBe(1)
    expect(loaded?.undoStack[0].id).toBe("act_new")
    expect(mockDecisions.find((d) => d.session_id === "session_old")).toBeUndefined()
    expect(mockUndoActions.find((u) => u.session_id === "session_old")).toBeUndefined()
  })
})
