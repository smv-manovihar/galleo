import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"
import fs from "fs"
import path from "path"
import crypto from "crypto"

const dirs = vi.hoisted(() => ({ data: "" }))
const trashed = vi.hoisted(() => [] as string[])

vi.mock("better-sqlite3", () => import("../../testing/node-sqlite"))
vi.mock("../../infrastructure/app-paths", async () => {
  const path = await import("path")
  const fs = await import("fs")
  const dir = (name: string) => {
    const full = path.join(dirs.data, name)
    fs.mkdirSync(full, { recursive: true })
    return full
  }
  return {
    getDatabasePath: () => path.join(dirs.data, "galleo.db"),
    getThumbnailCacheDir: () => dir("thumbnails"),
    getVideoFrameCacheDir: () => dir("frames"),
  }
})
const dialogChoice = vi.hoisted(() => ({ response: 0 }))
vi.mock("electron", async () => {
  const fs = await import("fs/promises")
  return {
    app: { getPath: () => dirs.data },
    BrowserWindow: class {},
    dialog: { showMessageBox: async () => dialogChoice },
    shell: {
      trashItem: async (p: string) => {
        trashed.push(p)
        await fs.rm(p)
      },
    },
  }
})
vi.mock("trash", async () => {
  const fs = await import("fs/promises")
  return {
    default: async (paths: string[]) => {
      for (const p of paths) {
        trashed.push(p)
        await fs.rm(p)
      }
    },
  }
})

import { makeTempDir, mediaItem, writeFile } from "../../testing/temp-library"
import { initDatabase, closeDatabase } from "../../infrastructure/database"
import { MediaRepository } from "../../repositories/media.repository"
import { SessionRepository } from "../../repositories/session.repository"
import { SettingsRepository } from "../../repositories/settings.repository"
import { FileOpsService } from "../file-ops.service"
import { DuplicateService } from "../duplicate.service"
import { planOrganization } from "../../core/organization"
import { mediaIdForPath } from "../../core/media-id"
import { DEFAULT_SETTINGS, MAX_UNDO_ENTRIES } from "../../../shared/constants"
import type { SessionCheckpoint } from "../../../shared/types/session"

const roots: string[] = []
let library = ""
const window = { webContents: { send: vi.fn() }, isDestroyed: () => false } as never

beforeEach(() => {
  closeDatabase()
  dirs.data = makeTempDir()
  library = makeTempDir().replace(/\\/g, "/")
  roots.push(dirs.data, library)
  trashed.length = 0
})

afterAll(() => {
  closeDatabase()
  for (const dir of roots) fs.rmSync(dir, { recursive: true, force: true })
})

const rows = <T = Record<string, unknown>>(sql: string) =>
  initDatabase().prepare(sql).all() as T[]

/** Indexes a file the way the scanner stores it. */
function index(filePath: string, extra = {}) {
  const item = mediaItem(mediaIdForPath(filePath), filePath, extra)
  new MediaRepository().upsertMany([item])
  return item
}

function checkpoint(extra: Partial<SessionCheckpoint>): SessionCheckpoint {
  return {
    sessionId: "s1",
    folderPath: library,
    totalFiles: 2,
    currentIndex: 0,
    decisions: {},
    undoStack: [],
    savedAt: "2024-01-01T00:00:00.000Z",
    ...extra,
  }
}

describe("organize", () => {
  const organize = async (
    items: ReturnType<typeof index>[],
    policy: "rename" | "skip" | "overwrite",
    copy = false,
    existing: string[] = []
  ) => {
    const plan = planOrganization({
      items,
      destinationDir: `${library}/out`,
      pattern: "YYYY/",
      existingFilePaths: new Set(existing.map((p) => p.toLowerCase())),
      conflictResolution: policy,
    })
    const result = await new FileOpsService().executeOrganization(
      plan,
      copy,
      window,
      [library],
      policy
    )
    expect(result.ok).toBe(true)
    return plan
  }

  it("moves into forward-slash paths and keeps the row, its id in step with its path", async () => {
    const source = writeFile(`${library}/a.jpg`, "A")
    const item = index(source, { reviewState: "keep" })
    new SessionRepository().saveCheckpoint(checkpoint({ decisions: { [item.id]: "keep" } }))

    const [planned] = await organize([item], "rename")
    expect(planned.targetPath).toBe(`${library}/out/2024/a.jpg`)

    const target = `${library}/out/2024/a.jpg`
    expect(fs.readFileSync(target, "utf-8")).toBe("A")
    expect(rows("SELECT id, path, review_state FROM media_items")).toEqual([
      { id: mediaIdForPath(target), path: target, review_state: "keep" },
    ])
    expect(rows("SELECT media_id FROM session_decisions")).toEqual([
      { media_id: mediaIdForPath(target) },
    ])
  })

  it.each(["rename", "skip", "overwrite"] as const)(
    "honours '%s' for a file that appeared after the preview",
    async (policy) => {
      const item = index(writeFile(`${library}/a.jpg`, "NEW"))
      const plan = planOrganization({
        items: [item],
        destinationDir: `${library}/out`,
        pattern: "YYYY/",
        existingFilePaths: new Set(),
        conflictResolution: policy,
      })
      const target = writeFile(`${library}/out/2024/a.jpg`, "OLD")

      await new FileOpsService().executeOrganization(plan, false, window, [library], policy)

      const read = (p: string) => fs.readFileSync(p, "utf-8")
      if (policy === "rename") {
        expect(read(target)).toBe("OLD")
        expect(read(`${library}/out/2024/a_1.jpg`)).toBe("NEW")
      } else if (policy === "skip") {
        expect(read(target)).toBe("OLD")
        expect(read(`${library}/a.jpg`)).toBe("NEW")
      } else {
        expect(trashed.map((p) => path.resolve(p))).toEqual([path.resolve(target)])
        expect(read(target)).toBe("NEW")
      }
    }
  )

  it("never replaces one selected file with another of the same name", async () => {
    const first = index(writeFile(`${library}/x/a.jpg`, "1"))
    const second = index(writeFile(`${library}/y/a.jpg`, "2"))
    await organize([first, second], "overwrite")
    expect(trashed).toEqual([])
    expect(fs.readdirSync(`${library}/out/2024`).sort()).toEqual(["a.jpg", "a_1.jpg"])
  })

  it.each([false, true])("leaves a file that is already in place alone (copy: %s)", async (copy) => {
    const placed = writeFile(`${library}/out/2024/a.jpg`, "A")
    const [planned] = await organize([index(placed)], "overwrite", copy, [placed])
    expect(planned).toMatchObject({ targetPath: placed, conflict: false })
    expect(trashed).toEqual([])
    expect(fs.readdirSync(`${library}/out/2024`)).toEqual(["a.jpg"])
  })
})

describe("path migration", () => {
  it("merges slash variants of one file and keeps the review decision", async () => {
    const canonical = "D:/Photos/Trip/a.jpg"
    const backslash = canonical.replace(/\//g, "\\")
    const oldId = crypto.createHash("sha256").update(backslash.toLowerCase()).digest("hex")
    const repo = new MediaRepository()
    repo.upsertMany([
      mediaItem(oldId, backslash, {
        reviewState: "keep",
        orientation: 90,
        isDuplicate: true,
        duplicateGroupId: "g1",
      }),
      mediaItem(mediaIdForPath(canonical), canonical, {
        exactHash: "h",
        isDuplicate: true,
        duplicateGroupId: "g1",
      }),
    ])
    // A lone row whose id no longer matches its path, as a move by an earlier version left it
    repo.upsertMany([mediaItem("stale-id", "D:\\Photos\\b.jpg")])
    new SessionRepository().saveCheckpoint(
      checkpoint({ decisions: { [oldId]: "keep", [mediaIdForPath(canonical)]: "delete" } })
    )
    initDatabase().exec("PRAGMA user_version = 7")
    closeDatabase()

    expect(rows("SELECT * FROM media_items ORDER BY path")).toMatchObject([
      {
        id: mediaIdForPath(canonical),
        path: canonical,
        review_state: "keep",
        orientation: 90,
        exact_hash: "h",
        is_duplicate: 0,
        duplicate_group_id: null,
      },
      { id: mediaIdForPath("D:/Photos/b.jpg"), path: "D:/Photos/b.jpg" },
    ])
    expect(rows("SELECT media_id, decision FROM session_decisions")).toEqual([
      { media_id: mediaIdForPath(canonical), decision: "keep" },
    ])
  })

  it("resets settings that had no effect, so behaviour does not change", () => {
    const stored = structuredClone(DEFAULT_SETTINGS)
    stored.scanning.maxDepth = 10
    stored.scanning.includeSubfolders = false
    stored.scanning.minFileSize = 1024
    stored.ui.reviewOrder = "worst-first"
    new SettingsRepository().saveSettings(stored)
    initDatabase().exec("PRAGMA user_version = 6")
    closeDatabase()

    const settings = new SettingsRepository().getSettings()
    expect(settings.scanning).toMatchObject({ includeSubfolders: true, maxDepth: 0, minFileSize: 0 })
    expect(settings.ui.reviewOrder).toBe("similarity")
  })
})

describe("quality recalibration", () => {
  const quality = {
    blurScore: 90,
    brightness: 20,
    peakBrightness: 250,
    contrast: 240,
    isDark: false,
    isBlurry: false,
    isScreenshot: false,
    isSmall: false,
    compositeScore: 100,
  }

  it("applies the scan's darkness rule, not a different one", () => {
    const repo = new MediaRepository()
    // High contrast night shot: below the threshold but not dark
    repo.upsertMany([mediaItem("a", "D:/a.jpg", { size: 100000, quality })])
    repo.recalibrateQualityThresholds({ ...DEFAULT_SETTINGS.quality, darknessThreshold: 45 }, 40)
    expect(repo.getById("a")?.quality).toMatchObject({ isDark: false, compositeScore: 100 })
  })

  it("updates the score together with the flags", () => {
    const repo = new MediaRepository()
    repo.upsertMany([mediaItem("a", "D:/a.jpg", { size: 100000, quality })])
    repo.recalibrateQualityThresholds({ ...DEFAULT_SETTINGS.quality, blurThreshold: 95 }, 40)
    const result = repo.getById("a")!.quality!
    expect(result.isBlurry).toBe(true)
    expect(result.compositeScore).toBeLessThan(100)
  })
})

describe("exact duplicates of large files", () => {
  it("does not treat files that only match in the sampled windows as copies", async () => {
    const content = Buffer.alloc(800 * 1024, 1)
    const other = Buffer.from(content)
    other[200 * 1024] = 2 // outside the sampled head, middle and tail
    const repo = new MediaRepository()
    for (const [name, data] of [["a", content], ["b", content], ["c", other]] as const) {
      index(writeFile(`${library}/${name}.jpg`, data), { size: data.length, exactHash: "sparse" })
    }

    await new DuplicateService().resolveDuplicatesInFolders([library], 18)

    const keys = repo.getAll().sort((a, b) => a.name.localeCompare(b.name)).map((i) => i.fullHash)
    expect(keys[0]).toBe(keys[1])
    expect(keys[2]).not.toBe(keys[0])
    expect(repo.getAll().filter((i) => i.isDuplicate).map((i) => i.name).sort()).toEqual([
      "a.jpg",
      "b.jpg",
    ])
  })
})

describe("session saves", () => {
  const undo = (n: number) => ({
    id: `u${n}`,
    type: "mark-keep" as const,
    mediaId: "a",
    timestamp: n,
    previousState: {},
    newState: { reviewState: "keep" as const },
  })

  it("caps the undo stack and keeps every decision", () => {
    const repo = new SessionRepository()
    const undoStack = Array.from({ length: MAX_UNDO_ENTRIES + 5 }, (_, i) => undo(i))
    repo.saveCheckpoint(checkpoint({ decisions: { a: "keep", b: "delete" }, undoStack }))
    const stored = repo.getCheckpoint(library)!
    expect(stored.undoStack).toHaveLength(MAX_UNDO_ENTRIES)
    expect(stored.undoStack[0].id).toBe("u5")
    expect(stored.decisions).toEqual({ a: "keep", b: "delete" })
  })

  it("writes only what changed, also on the first save after a restart", async () => {
    new SessionRepository().saveCheckpoint(
      checkpoint({ decisions: { a: "keep", b: "keep" }, undoStack: [undo(1)] })
    )
    vi.resetModules() // forget what was last written, like a new app run
    const restarted = await import("../../repositories/session.repository")
    const db = (await import("../../infrastructure/database")).initDatabase()
    db.exec(`
      CREATE TABLE writes (n INTEGER);
      CREATE TRIGGER w1 AFTER INSERT ON session_decisions BEGIN INSERT INTO writes VALUES (1); END;
      CREATE TRIGGER w2 AFTER INSERT ON undo_actions BEGIN INSERT INTO writes VALUES (1); END;
    `)

    new restarted.SessionRepository().saveCheckpoint(
      checkpoint({ decisions: { a: "keep", b: "delete" }, undoStack: [undo(1)] })
    )

    expect(db.prepare("SELECT COUNT(*) AS n FROM writes").get()).toEqual({ n: 1 })
    expect(new restarted.SessionRepository().getCheckpoint(library)!.decisions).toEqual({
      a: "keep",
      b: "delete",
    })
    db.close()
  })
})

describe("trash mode", () => {
  const folders = (extra: object) => ({ ...DEFAULT_SETTINGS.folders, ...extra })

  it("moves files into the chosen app trash folder without overwriting", async () => {
    const appTrash = makeTempDir().replace(/\\/g, "/")
    roots.push(appTrash)
    writeFile(`${appTrash}/a.jpg`, "OLDER")
    const source = writeFile(`${library}/a.jpg`, "A")
    await new FileOpsService().trashFiles(
      [source],
      undefined,
      folders({ trashMode: "app-trash", appTrashPath: appTrash })
    )
    expect(fs.readdirSync(appTrash).sort()).toEqual(["a.jpg", "a_1.jpg"])
    expect(fs.existsSync(source)).toBe(false)
  })

  it("deletes permanently only after the native confirmation", async () => {
    const source = writeFile(`${library}/a.jpg`, "A")
    const remove = () =>
      new FileOpsService().trashFiles([source], undefined, folders({ trashMode: "permanent" }))

    dialogChoice.response = 0
    await remove()
    expect(fs.existsSync(source)).toBe(true)

    dialogChoice.response = 1
    await remove()
    expect(fs.existsSync(source)).toBe(false)
    expect(trashed).toEqual([])
  })
})
