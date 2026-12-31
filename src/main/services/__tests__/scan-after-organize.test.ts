import { describe, it, expect, vi, afterAll } from "vitest"
import fs from "fs"
import path from "path"
import sharp from "sharp"

const dirs = vi.hoisted(() => ({ data: "" }))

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
vi.mock("electron", () => ({
  app: { getPath: () => dirs.data },
  BrowserWindow: class {},
  dialog: {},
  shell: {},
  nativeTheme: {},
}))
vi.mock("../ai-indexer.service", () => ({ aiIndexerService: { stopIndexing: vi.fn() } }))
vi.mock("../storage.service", () => ({ storageService: { invalidateCache: vi.fn() } }))

import { makeTempDir } from "../../testing/temp-library"
import { closeDatabase } from "../../infrastructure/database"
import { MediaRepository } from "../../repositories/media.repository"
import { SettingsRepository } from "../../repositories/settings.repository"
import { ScannerService } from "../scanner.service"
import { FileOpsService } from "../file-ops.service"
import { planOrganization } from "../../core/organization"
import { DEFAULT_SETTINGS } from "../../../shared/constants"

dirs.data = makeTempDir()
const library = makeTempDir().replace(/\\/g, "/")
const window = {
  isDestroyed: () => false,
  webContents: { send: vi.fn(), isDestroyed: () => false },
} as never

afterAll(async () => {
  closeDatabase()
  for (const dir of [dirs.data, library]) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe("scan", () => {
  const scanner = new ScannerService()
  const media = new MediaRepository()
  const scan = async () => {
    expect((await scanner.scanFolders([library], window, true)).ok).toBe(true)
    // Post-processing runs after the call returns
    await (scanner as unknown as { activePostProcessingPromise: Promise<void> | null })
      .activePostProcessingPromise
  }
  const write = async (relative: string) => {
    const file = path.join(library, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    await sharp({ create: { width: 64, height: 64, channels: 3, background: "#468" } })
      .jpeg()
      .toFile(file)
  }

  it("keeps one row per file through organize and a forced rescan", async () => {
    await write("Temp/a.jpg")
    new SettingsRepository().saveSettings({
      ...DEFAULT_SETTINGS,
      folders: { ...DEFAULT_SETTINGS.folders, roots: [{ path: library, enabled: true }] },
      scanning: { ...DEFAULT_SETTINGS.scanning, excludePatterns: [] },
    })
    await scan()
    const [before] = media.getAll()
    media.updateReviewState(before.id, "keep")

    const plan = planOrganization({
      items: media.getAll(),
      destinationDir: `${library}/sorted`,
      pattern: "YYYY/",
      existingFilePaths: new Set(),
    })
    await new FileOpsService().executeOrganization(plan, false, window, [library])
    await scan()

    const after = media.getAll()
    expect(after).toHaveLength(1)
    expect(after[0]).toMatchObject({ reviewState: "keep", isDuplicate: false })
    expect(after[0].path).toBe(plan[0].targetPath)
  })

  it("honours the subfolder, depth and size settings", async () => {
    await write("top.jpg")
    await write("one/two/deep.jpg")
    const settings = new SettingsRepository()
    const scanWith = async (scanning: object) => {
      const current = settings.getSettings()
      settings.saveSettings({ ...current, scanning: { ...current.scanning, ...scanning } })
      await scan()
      const counted = (await scanner.countMediaFiles([library]))[0].count
      expect(counted).toBe(media.getAll().length)
      return media.getAll().map((i) => i.name).sort()
    }

    expect(await scanWith({})).toEqual(["a.jpg", "deep.jpg", "top.jpg"])
    expect(await scanWith({ includeSubfolders: false })).toEqual(["top.jpg"])
    expect(await scanWith({ includeSubfolders: true, maxDepth: 1 })).toEqual(["top.jpg"])
    expect(await scanWith({ maxDepth: 0, minFileSize: 10_000_000 })).toEqual([])
    expect(await scanWith({ minFileSize: 0, maxFileSize: 10 })).toEqual([])
  })
})
