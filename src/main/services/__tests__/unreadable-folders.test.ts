import { describe, it, expect, vi, beforeEach, afterAll } from "vitest"
import fs from "fs"
import path from "path"
import sharp from "sharp"

const dirs = vi.hoisted(() => ({ data: "" }))
/** Paths whose listing or stat fails with the given code */
const faults = vi.hoisted(() => new Map<string, string>())

vi.mock("fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("fs/promises")>()
  const failing =
    <T extends (...args: never[]) => unknown>(fn: T) =>
    (...args: Parameters<T>) => {
      const code = faults.get(String(args[0]).replace(/\\/g, "/"))
      if (code) return Promise.reject(Object.assign(new Error(code), { code }))
      return fn(...args)
    }
  const mocked = { ...real, readdir: failing(real.readdir), stat: failing(real.stat) }
  return { ...mocked, default: mocked }
})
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
  dialog: { showMessageBox: async () => ({ response: 1 }) },
  shell: { trashItem: vi.fn() },
  nativeTheme: {},
}))
vi.mock("trash", () => ({ default: vi.fn() }))
vi.mock("../ai-indexer.service", () => ({ aiIndexerService: { stopIndexing: vi.fn() } }))
vi.mock("../storage.service", () => ({ storageService: { invalidateCache: vi.fn() } }))

import { makeTempDir } from "../../testing/temp-library"
import { closeDatabase } from "../../infrastructure/database"
import { MediaRepository } from "../../repositories/media.repository"
import { SettingsRepository } from "../../repositories/settings.repository"
import { ScannerService } from "../scanner.service"
import { FileOpsService } from "../file-ops.service"
import { DEFAULT_SETTINGS } from "../../../shared/constants"

const made: string[] = []
let library = ""
const send = vi.fn()
const window = { isDestroyed: () => false, webContents: { send, isDestroyed: () => false } } as never
const media = new MediaRepository()

const names = () => media.getAll().map((i) => i.name).sort()
const rootSettings = () => new SettingsRepository().getSettings().folders.roots[0]
const unreadableSent = () =>
  send.mock.calls.filter((c) => c[0] === "scan:complete").at(-1)![1].unreadableFolders

async function scan() {
  const scanner = new ScannerService()
  expect((await scanner.scanFolders([library], window)).ok).toBe(true)
  await (scanner as unknown as { activePostProcessingPromise: Promise<void> | null })
    .activePostProcessingPromise
}

beforeEach(async () => {
  closeDatabase()
  faults.clear()
  send.mockClear()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  dirs.data = makeTempDir()
  library = makeTempDir().replace(/\\/g, "/")
  made.push(dirs.data, library, `${library}-away`)
  for (const relative of ["top.jpg", "sub/a.jpg", "sub/b.jpg"]) {
    const file = path.join(library, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    await sharp({ create: { width: 32, height: 32, channels: 3, background: "#468" } })
      .jpeg()
      .toFile(file)
  }
  new SettingsRepository().saveSettings({
    ...DEFAULT_SETTINGS,
    folders: { ...DEFAULT_SETTINGS.folders, roots: [{ path: library, enabled: true }] },
  })
  await scan()
  for (const item of media.getAll()) media.updateReviewState(item.id, "keep")
})

afterAll(() => {
  closeDatabase()
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true })
})

const allKept = () => expect(media.getAll().every((i) => i.reviewState === "keep")).toBe(true)

describe("scanning when something cannot be read", () => {
  it("keeps everything while the drive is away, and picks it up again", async () => {
    const before = rootSettings().lastScannedMtime
    fs.renameSync(library, `${library}-away`)

    await scan()
    expect(names()).toEqual(["a.jpg", "b.jpg", "top.jpg"])
    expect(unreadableSent()).toEqual([library])
    expect(rootSettings().lastScannedMtime).toBe(before)

    fs.renameSync(`${library}-away`, library)
    await scan()
    expect(names()).toEqual(["a.jpg", "b.jpg", "top.jpg"])
    expect(unreadableSent()).toEqual([])
    allKept()
  })

  it("keeps everything when an unmounted drive leaves an empty folder", async () => {
    fs.renameSync(library, `${library}-away`)
    fs.mkdirSync(library)
    await scan()
    expect(names()).toEqual(["a.jpg", "b.jpg", "top.jpg"])
    fs.rmdirSync(library)
    fs.renameSync(`${library}-away`, library)
  })

  it.each(["EPERM", "ENOENT"])("keeps a subfolder that fails to list (%s)", async (code) => {
    faults.set(`${library}/sub`, code)
    await scan()
    expect(names()).toEqual(["a.jpg", "b.jpg", "top.jpg"])
    expect(unreadableSent()).toEqual([`${library}/sub`])
    allKept()
  })

  it("keeps a file that cannot be stat'ed", async () => {
    faults.set(`${library}/sub/a.jpg`, "EACCES")
    await scan()
    expect(names()).toEqual(["a.jpg", "b.jpg", "top.jpg"])
  })

  it("still removes a deleted file and a deleted subfolder", async () => {
    fs.rmSync(`${library}/sub/a.jpg`)
    await scan()
    expect(names()).toEqual(["b.jpg", "top.jpg"])

    fs.rmSync(`${library}/sub`, { recursive: true })
    await scan()
    expect(names()).toEqual(["top.jpg"])
    expect(unreadableSent()).toEqual([])
  })
})

describe("removing files whose drive is away", () => {
  it.each(["recycle-bin", "app-trash", "permanent"] as const)(
    "does not count them as removed (%s)",
    async (trashMode) => {
      const paths = media.getAll().map((i) => i.path)
      const appTrash = makeTempDir()
      made.push(appTrash)
      fs.renameSync(library, `${library}-away`)

      const result = await new FileOpsService().trashFiles(paths, undefined, {
        ...DEFAULT_SETTINGS.folders,
        trashMode,
        appTrashPath: appTrash,
      })

      expect(result.ok && result.data.successfulPaths).toEqual([])
      expect(names()).toEqual(["a.jpg", "b.jpg", "top.jpg"])
      allKept()
      fs.renameSync(`${library}-away`, library)
    }
  )
})
