import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import fs from "fs"
import path from "path"
import crypto from "crypto"

const state = vi.hoisted(() => ({ dir: "" }))
vi.mock("electron", () => ({
  app: { getVersion: () => "1.0.0", getPath: () => `${state.dir}-no-temp`, quit: vi.fn() },
  shell: { openPath: vi.fn(async () => "") },
}))
vi.mock("child_process", () => ({ spawn: vi.fn(() => ({ unref: vi.fn() })) }))
vi.mock("../storage.service", () => ({ storageService: { invalidateCache: vi.fn() } }))
vi.mock("../../infrastructure/app-paths", () => ({
  getUpdateCachePath: () => `${state.dir}/cache.json`,
  getUpdatesDir: () => state.dir,
}))

import { spawn } from "child_process"
import { app } from "electron"
import { UpdateService, isTrustedUpdateUrl } from "../update.service"
import { makeTempDir } from "../../testing/temp-library"

const BASE = "https://github.com/smv-manovihar/galleo/releases/download/v2.0.0/"
// One installer per platform, so the test picks one wherever it runs
const NAME = { win32: "Galleo-Setup-2.0.0.exe", darwin: "Galleo-2.0.0.dmg" }[
  process.platform as string
] ?? "Galleo-2.0.0.AppImage"
const CONTENT = "installer bytes"
const DIGEST = `sha256:${crypto.createHash("sha256").update(CONTENT).digest("hex")}`
const window = { isDestroyed: () => false, webContents: { send: vi.fn() } } as never

function serve(digest: string | undefined, redirectTo?: string, url = BASE + NAME) {
  const fetchMock = vi.fn(async (input: string) => {
    if (input.includes("api.github.com")) {
      return Response.json({ assets: [{ name: NAME, browser_download_url: url, digest }] })
    }
    if (input === url && redirectTo) {
      return new Response(null, { status: 302, headers: { location: redirectTo } })
    }
    return new Response(CONTENT)
  })
  vi.stubGlobal("fetch", fetchMock)
  return fetchMock
}

beforeEach(() => {
  state.dir = makeTempDir()
  vi.mocked(app.quit).mockClear()
})
afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(state.dir, { recursive: true, force: true })
})

describe("update download", () => {
  it("accepts only HTTPS GitHub release locations", () => {
    expect(isTrustedUpdateUrl(BASE + NAME)).toBe(true)
    expect(isTrustedUpdateUrl("https://release-assets.githubusercontent.com/x")).toBe(true)
    expect(isTrustedUpdateUrl(BASE.replace("https", "http") + NAME)).toBe(false)
    expect(isTrustedUpdateUrl("https://github.com/someone/else/releases/download/v1/a.exe")).toBe(false)
    expect(isTrustedUpdateUrl("https://github.com.evil.test/a.exe")).toBe(false)
  })

  it("keeps a download that matches its digest and installs it", async () => {
    serve(DIGEST, "https://objects.githubusercontent.com/asset")
    const service = new UpdateService()
    const result = await service.downloadUpdate(window)
    expect(result.ok).toBe(true)
    expect(fs.readFileSync(path.join(state.dir, NAME), "utf-8")).toBe(CONTENT)
    expect((await service.installUpdate()).ok).toBe(true)
    // On Windows the installer runs without its wizard and opens the app again
    if (process.platform === "win32") {
      expect(vi.mocked(spawn).mock.calls[0].slice(0, 2)).toEqual([
        path.join(state.dir, NAME),
        ["/S", "--updated", "--force-run"],
      ])
    }
  })

  it("refuses to install a file that changed after download", async () => {
    serve(DIGEST)
    const service = new UpdateService()
    await service.downloadUpdate(window)
    fs.appendFileSync(path.join(state.dir, NAME), "tampered")
    expect((await service.installUpdate()).ok).toBe(false)
    expect(app.quit).not.toHaveBeenCalled()
  })

  it.each([
    ["a missing digest", undefined, undefined, undefined],
    ["a wrong digest", `sha256:${"0".repeat(64)}`, undefined, undefined],
    ["a redirect off GitHub", DIGEST, "https://evil.test/a.exe", undefined],
    ["an untrusted asset URL", DIGEST, undefined, "https://evil.test/a.exe"],
  ])("refuses %s", async (_label, digest, redirect, url) => {
    const fetchMock = serve(digest, redirect, url)
    const result = await new UpdateService().downloadUpdate(window)
    expect(result.ok).toBe(false)
    expect(fs.readdirSync(state.dir)).toEqual([])
    expect(fetchMock.mock.calls.map((c) => c[0])).not.toContain("https://evil.test/a.exe")
  })

  it("can be cancelled", async () => {
    serve(DIGEST)
    const service = new UpdateService()
    const pending = service.downloadUpdate(window)
    service.cancelDownload()
    const result = await pending
    expect(result).toMatchObject({ ok: false, error: { message: "Download cancelled" } })
  })
})
