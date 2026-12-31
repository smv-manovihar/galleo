import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"
import fs from "fs"
import path from "path"

const dirs = vi.hoisted(() => ({ data: "" }))

vi.mock("better-sqlite3", () => import("../../testing/node-sqlite"))
vi.mock("../../infrastructure/app-paths", async () => {
  const path = await import("path")
  return {
    getDatabasePath: () => path.join(dirs.data, "galleo.db"),
    getThumbnailCacheDir: () => path.join(dirs.data, "thumbnails"),
    getVideoFrameCacheDir: () => path.join(dirs.data, "frames"),
  }
})
vi.mock("electron", () => ({ app: {}, BrowserWindow: class {}, dialog: {}, shell: {}, nativeTheme: {} }))
vi.mock("../ai-indexer.service", () => ({ aiIndexerService: { stopIndexing: vi.fn() } }))
vi.mock("../storage.service", () => ({ storageService: { invalidateCache: vi.fn() } }))

import NodeSqliteDatabase from "../../testing/node-sqlite"
import { makeTempDir, mediaItem, writeFile } from "../../testing/temp-library"
import { initDatabase, closeDatabase } from "../../infrastructure/database"
import { BACKUP_SUFFIX } from "../../infrastructure/database-backup"
import { MediaRepository } from "../../repositories/media.repository"
import { SettingsRepository } from "../../repositories/settings.repository"
import { FileOpsService } from "../file-ops.service"
import { ScannerService } from "../scanner.service"
import { planOrganization } from "../../core/organization"
import { DEFAULT_SETTINGS } from "../../../shared/constants"

const made: string[] = []
const dbFile = () => path.join(dirs.data, "galleo.db")
const backupFile = () => `${dbFile()}${BACKUP_SUFFIX}`

beforeEach(() => {
  closeDatabase()
  dirs.data = makeTempDir()
  made.push(dirs.data)
})

afterAll(() => {
  closeDatabase()
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
})

/** An existing library from before the path migration, with a backslash row. */
function seedOldDatabase(rows: { id: string; path: string; state: "keep" | "pending" }[]) {
  const repo = new MediaRepository()
  repo.upsertMany(rows.map((r) => mediaItem(r.id, r.path, { reviewState: r.state })))
  initDatabase().exec("PRAGMA user_version = 6")
  closeDatabase()
}

const storedPaths = (file: string) => {
  const db = new NodeSqliteDatabase(file)
  const rows = db.prepare("SELECT path FROM media_items ORDER BY path").all() as { path: string }[]
  const version = db.pragma("user_version", { simple: true })
  db.close()
  return { paths: rows.map((r) => r.path), version }
}

describe("backup before the path migration", () => {
  it("keeps the old contents, once", () => {
    seedOldDatabase([{ id: "old", path: "D:\\Photos\\a.jpg", state: "keep" }])
    initDatabase()

    expect(storedPaths(backupFile())).toEqual({ paths: ["D:\\Photos\\a.jpg"], version: 6 })
    expect(new MediaRepository().getAll()[0].path).toBe("D:/Photos/a.jpg")
    expect(fs.existsSync(`${backupFile()}.tmp`)).toBe(false)

    // A later attempt must not replace the earlier copy
    initDatabase().exec("PRAGMA user_version = 7")
    closeDatabase()
    initDatabase()
    expect(storedPaths(backupFile()).paths).toEqual(["D:\\Photos\\a.jpg"])
  })

  it("makes none for a new database", () => {
    initDatabase()
    expect(fs.existsSync(backupFile())).toBe(false)
  })

  it("leaves the rows alone when the copy cannot be written", () => {
    seedOldDatabase([{ id: "old", path: "D:\\Photos\\a.jpg", state: "keep" }])
    fs.mkdirSync(`${backupFile()}.tmp`) // nothing can be written over a directory
    const error = vi.spyOn(console, "error").mockImplementation(() => {})

    initDatabase()

    expect(fs.existsSync(backupFile())).toBe(false)
    expect(new MediaRepository().getAll()[0]).toMatchObject({
      id: "old",
      path: "D:\\Photos\\a.jpg",
      reviewState: "keep",
    })
    expect(initDatabase().pragma("user_version", { simple: true })).toBe(7)
    error.mockRestore()
  })
})

const window = {
  isDestroyed: () => false,
  webContents: { send: vi.fn(), isDestroyed: () => false },
} as never

describe.runIf(process.platform === "win32")("running on rows the migration has not rewritten", () => {
  it("scans and organizes without losing review decisions or pairing a file with itself", async () => {
    const library = makeTempDir().replace(/\\/g, "/")
    made.push(library)
    const one = writeFile(`${library}/one.jpg`, "not an image")
    const two = writeFile(`${library}/two.jpg`, "another")
    const back = (p: string) => p.replace(/\//g, "\\")
    new SettingsRepository().saveSettings({
      ...DEFAULT_SETTINGS,
      folders: { ...DEFAULT_SETTINGS.folders, roots: [{ path: library, enabled: true }] },
    })
    // one.jpg has two rows, as earlier versions could leave it
    seedOldDatabase([
      { id: "a-new", path: one, state: "pending" },
      { id: "a-old", path: back(one), state: "keep" },
      { id: "b-old", path: back(two), state: "keep" },
    ])
    fs.mkdirSync(`${backupFile()}.tmp`)
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(console, "warn").mockImplementation(() => {})

    const scanner = new ScannerService()
    const media = new MediaRepository()
    const scan = async () => {
      expect((await scanner.scanFolders([library], window, true)).ok).toBe(true)
      await (scanner as unknown as { activePostProcessingPromise: Promise<void> | null })
        .activePostProcessingPromise
    }
    await scan()

    expect(media.getById("a-old")?.reviewState).toBe("keep")
    expect(media.getById("b-old")?.reviewState).toBe("keep")
    expect(media.getAll().filter((i) => i.isDuplicate)).toEqual([])
    expect(media.hasPath(two)).toBe(true)

    const plan = planOrganization({
      items: [media.getById("b-old")!],
      destinationDir: `${library}/sorted`,
      pattern: "YYYY/",
      existingFilePaths: new Set(),
    })
    await new FileOpsService().executeOrganization(plan, false, window, [library])
    const moved = media.getAll().filter((i) => i.name === "two.jpg")
    expect(moved).toHaveLength(1)
    expect(moved[0]).toMatchObject({ path: plan[0].targetPath, reviewState: "keep" })
    vi.restoreAllMocks()
  })

  it("organizes a row that still has backslashes and keeps its decision", async () => {
    const library = makeTempDir().replace(/\\/g, "/")
    made.push(library)
    const file = writeFile(`${library}/a.jpg`, "A")
    seedOldDatabase([{ id: "old", path: file.replace(/\//g, "\\"), state: "keep" }])
    fs.mkdirSync(`${backupFile()}.tmp`)
    vi.spyOn(console, "error").mockImplementation(() => {})

    const media = new MediaRepository()
    const plan = planOrganization({
      items: media.getAll(),
      destinationDir: `${library}/sorted`,
      pattern: "YYYY/",
      existingFilePaths: new Set(),
    })
    await new FileOpsService().executeOrganization(plan, false, window, [library])

    expect(media.getAll()).toMatchObject([{ path: plan[0].targetPath, reviewState: "keep" }])
    vi.restoreAllMocks()
  })
})
