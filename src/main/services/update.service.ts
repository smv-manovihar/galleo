import { app, BrowserWindow, shell } from "electron"
import { spawn } from "child_process"
import fs from "fs/promises"
import { createReadStream, createWriteStream, existsSync } from "fs"
import { createHash } from "crypto"
import { Readable, Transform } from "stream"
import { pipeline } from "stream/promises"
import type { ReadableStream as WebReadableStream } from "stream/web"
import path from "path"

import { type Result, ok, fail } from "../../shared/types/results"
import {
  IPC_CHANNELS,
  type UpdateCheckResult,
  type DownloadedInstallerInfo,
} from "../../shared/types/ipc"
import {
  getUpdateCachePath,
  getUpdatesDir,
} from "../infrastructure/app-paths"
import { storageService } from "./storage.service"

const GITHUB_RELEASES_URL =
  "https://api.github.com/repos/smv-manovihar/galleo/releases/latest"

const RELEASE_DOWNLOAD_PREFIX = "/smv-manovihar/galleo/releases/download/"
// Where GitHub redirects release asset downloads to
const ASSET_CDN_HOSTS = ["objects.githubusercontent.com", "release-assets.githubusercontent.com"]
const MAX_REDIRECTS = 5
const DIGEST_SUFFIX = ".sha256"

/** HTTPS only: this repository's release download on github.com, or GitHub's asset CDN. */
export function isTrustedUpdateUrl(url: string): boolean {
  try {
    const { protocol, hostname, port, username, pathname } = new URL(url)
    if (protocol !== "https:" || port || username) return false
    if (hostname === "github.com") return pathname.startsWith(RELEASE_DOWNLOAD_PREFIX)
    return ASSET_CDN_HOSTS.includes(hostname)
  } catch {
    return false
  }
}

async function sha256OfFile(filePath: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer)
  return hash.digest("hex")
}

const CACHE_TTL_MS = 60 * 60 * 1000 // 1 hour TTL

interface UpdateCache {
  data: UpdateCheckResult
  etag?: string
  timestamp: number
}

interface GitHubReleaseAsset {
  name: string
  browser_download_url: string
  /** "sha256:<hex>", computed by GitHub when the asset is uploaded */
  digest?: string
}

interface GitHubRelease {
  tag_name?: string
  html_url: string
  body?: string
  published_at?: string
  assets?: GitHubReleaseAsset[]
}

export class UpdateService {
  private static inMemoryCache: UpdateCache | null = null
  private downloadedInstallerPath: string | null = null
  private downloadAbortController: AbortController | null = null

  public static clearInMemoryCache(): void {
    UpdateService.inMemoryCache = null
  }

  public getDownloadedInstallerPath(): string | null {
    return this.downloadedInstallerPath
  }

  public setDownloadedInstallerPathForTesting(filePath: string | null): void {
    this.downloadedInstallerPath = filePath
  }

  private getCacheFilePath(): string {
    return getUpdateCachePath()
  }

  private async loadCache(): Promise<UpdateCache | null> {
    if (UpdateService.inMemoryCache) {
      return UpdateService.inMemoryCache
    }
    try {
      const filePath = this.getCacheFilePath()
      const content = await fs.readFile(filePath, "utf-8")
      const parsed = JSON.parse(content) as UpdateCache
      if (parsed && parsed.data && typeof parsed.timestamp === "number") {
        UpdateService.inMemoryCache = parsed
        return parsed
      }
    } catch {
      // Cache file doesn't exist yet
    }
    return null
  }

  private async saveCache(cache: UpdateCache): Promise<void> {
    UpdateService.inMemoryCache = cache
    try {
      const filePath = this.getCacheFilePath()
      await fs.writeFile(filePath, JSON.stringify(cache, null, 2), "utf-8")
    } catch (e) {
      console.warn("Failed to persist update cache to disk:", e)
    }
  }

  /**
   * Checks for application updates by fetching the latest release from GitHub.
   * Uses caching and ETag header checks to reduce API requests and avoid rate limits.
   *
   * @param {boolean} [force=false] Bypasses TTL to perform a conditional HTTP fetch.
   * @returns {Promise<Result<UpdateCheckResult>>} The result containing update availability and metadata.
   */
  public async checkForUpdates(
    force = false
  ): Promise<Result<UpdateCheckResult>> {
    this.cleanupPreviousVersions().catch(() => {})
    const cached = await this.loadCache()
    const now = Date.now()
    const currentVersion = app.getVersion()

    if (!force && cached && now - cached.timestamp < CACHE_TTL_MS) {
      const synchronizedData: UpdateCheckResult = {
        ...cached.data,
        currentVersion,
        updateAvailable: this.isVersionNewer(
          currentVersion,
          cached.data.latestVersion
        ),
      }
      if (cached.data.currentVersion !== currentVersion) {
        cached.data = synchronizedData
        this.saveCache(cached).catch(() => {})
      }
      return ok(synchronizedData)
    }

    try {
      const headers: Record<string, string> = {
        "User-Agent": "galleo-update-checker",
        Accept: "application/vnd.github.v3+json",
      }

      if (cached?.etag) {
        headers["If-None-Match"] = cached.etag
      }

      const response = await fetch(GITHUB_RELEASES_URL, {
        headers,
        signal: AbortSignal.timeout(10000),
      })

      if (response.status === 304 && cached) {
        cached.timestamp = now
        cached.data.currentVersion = currentVersion
        cached.data.updateAvailable = this.isVersionNewer(
          currentVersion,
          cached.data.latestVersion
        )
        await this.saveCache(cached)
        return ok(cached.data)
      }

      if (!response.ok) {
        const isRateLimited =
          response.status === 403 || response.status === 429
        if (isRateLimited) {
          if (cached) {
            console.warn(
              "GitHub update check rate limited; serving cached update result."
            )
            const synchronizedData: UpdateCheckResult = {
              ...cached.data,
              currentVersion,
              updateAvailable: this.isVersionNewer(
                currentVersion,
                cached.data.latestVersion
              ),
            }
            return ok(synchronizedData)
          }
          return fail({
            code: "UNKNOWN",
            message:
              "GitHub API rate limit exceeded. Please try again later.",
          })
        }

        if (response.status === 404) {
          const fallbackData: UpdateCheckResult = {
            updateAvailable: false,
            currentVersion,
            latestVersion: currentVersion,
            releaseUrl: "https://github.com/smv-manovihar/galleo/releases",
            downloadUrl: "https://github.com/smv-manovihar/galleo/releases",
          }
          await this.saveCache({
            data: fallbackData,
            timestamp: now,
          })
          return ok(fallbackData)
        }

        if (cached) {
          const synchronizedData: UpdateCheckResult = {
            ...cached.data,
            currentVersion,
            updateAvailable: this.isVersionNewer(
              currentVersion,
              cached.data.latestVersion
            ),
          }
          return ok(synchronizedData)
        }

        return fail({
          code: "UNKNOWN",
          message: `Failed to fetch updates: ${response.statusText}`,
        })
      }

      const etag = response.headers.get("etag") || undefined
      const releaseInfo = (await response.json()) as GitHubRelease
      const latestVersion = releaseInfo.tag_name?.replace(/^v/, "").trim() || ""

      if (!latestVersion) {
        if (cached) {
          const synchronizedData: UpdateCheckResult = {
            ...cached.data,
            currentVersion,
            updateAvailable: this.isVersionNewer(
              currentVersion,
              cached.data.latestVersion
            ),
          }
          return ok(synchronizedData)
        }
        return fail({
          code: "UNKNOWN",
          message: "GitHub response is missing tag_name",
        })
      }

      const updateAvailable = this.isVersionNewer(
        currentVersion,
        latestVersion
      )

      const platform = process.platform
      const arch = process.arch
      let downloadUrl = releaseInfo.html_url

      if (releaseInfo.assets && Array.isArray(releaseInfo.assets)) {
        const asset = this.findMatchingAsset(releaseInfo.assets, platform, arch)
        if (asset) {
          downloadUrl = asset.browser_download_url
        }
      }

      const resultData: UpdateCheckResult = {
        updateAvailable,
        currentVersion,
        latestVersion,
        releaseUrl: releaseInfo.html_url,
        downloadUrl,
        releaseNotes: releaseInfo.body || undefined,
        releaseDate: releaseInfo.published_at || undefined,
      }

      await this.saveCache({
        data: resultData,
        etag,
        timestamp: now,
      })

      return ok(resultData)
    } catch (e: unknown) {
      if (cached) {
        const synchronizedData: UpdateCheckResult = {
          ...cached.data,
          currentVersion,
          updateAvailable: this.isVersionNewer(
            currentVersion,
            cached.data.latestVersion
          ),
        }
        return ok(synchronizedData)
      }
      const message =
        e instanceof Error ? e.message : "Check for updates failed"
      return fail({
        code: "UNKNOWN",
        message,
      })
    }
  }

  /**
   * Cleans up older installer binaries and temporary download artifacts from
   * the updates directory and temporary locations to reclaim disk space.
   *
   * @param {string} [activeInstallerPath] If provided, removes all installer files except this active one.
   */
  public async cleanupPreviousVersions(
    activeInstallerPath?: string
  ): Promise<void> {
    try {
      const updatesDir = getUpdatesDir()
      const entries = await fs.readdir(updatesDir, { withFileTypes: true })
      const normalizedActive = activeInstallerPath
        ? path.resolve(activeInstallerPath)
        : null

      for (const entry of entries) {
        if (!entry.isFile()) continue
        const filePath = path.resolve(path.join(updatesDir, entry.name))

        if (normalizedActive && filePath === normalizedActive) {
          continue
        }

        const isInstallerOrTemp =
          /\.(exe|msi|dmg|pkg|appimage|deb|rpm|zip|tmp|crdownload|download|partial)$/i.test(
            entry.name
          )
        if (!isInstallerOrTemp) continue

        if (!normalizedActive) {
          const fileVersion = this.extractVersionFromFilename(entry.name)
          const currentVersion = app.getVersion()
          const isTemp = /\.(tmp|crdownload|download|partial)$/i.test(entry.name)
          if (
            isTemp ||
            (fileVersion && !this.isVersionNewer(currentVersion, fileVersion))
          ) {
            await fs.unlink(filePath).catch(() => {})
          }
        } else {
          await fs.unlink(filePath).catch(() => {})
        }
        if (!existsSync(filePath)) {
          await fs.unlink(`${filePath}${DIGEST_SUFFIX}`).catch(() => {})
        }
      }

      // Also clean up any legacy installer leftovers from temp directory
      try {
        const tempDir = app.getPath("temp")
        const tempEntries = await fs.readdir(tempDir, { withFileTypes: true })
        for (const entry of tempEntries) {
          if (!entry.isFile()) continue
          const fullPath = path.resolve(path.join(tempDir, entry.name))
          if (normalizedActive && fullPath === normalizedActive) continue
          if (
            /^galleo.*(setup|installer|\.appimage|\.dmg|\.deb|\.exe)/i.test(
              entry.name
            )
          ) {
            await fs.unlink(fullPath).catch(() => {})
          }
        }
      } catch {
        // Ignore temp directory cleanup errors
      }
    } catch (e) {
      console.warn("Failed to cleanup previous update installers:", e)
    }
  }

  /**
   * Extracts a SemVer version string from an installer filename.
   */
  public extractVersionFromFilename(filename: string): string | null {
    const withoutExt = filename.replace(
      /\.(exe|msi|dmg|pkg|appimage|deb|rpm|zip|blockmap|tmp|crdownload|download|partial)$/i,
      ""
    )
    const match = withoutExt.match(
      /(?:[v\-_])?(\d+\.\d+\.\d+(?:-(?:alpha|beta|rc|dev|preview)(?:\.\d+)?)?)/i
    )
    if (match) return match[1]
    const fallback = withoutExt.match(/(\d+\.\d+\.\d+)/)
    return fallback ? fallback[1] : null
  }

  /**
   * Retrieves metadata regarding the currently downloaded installer file on disk, if any.
   */
  public async getDownloadedInstallerInfo(): Promise<
    Result<DownloadedInstallerInfo | null>
  > {
    try {
      const installerPath = this.downloadedInstallerPath

      if (installerPath && existsSync(installerPath)) {
        const stat = await fs.stat(installerPath)
        const filename = path.basename(installerPath)
        const version = this.extractVersionFromFilename(filename) || undefined
        const isCurrentVersion = version
          ? version === app.getVersion()
          : undefined

        return ok({
          path: installerPath,
          filename,
          sizeBytes: stat.size,
          version,
          isCurrentVersion,
        })
      }

      // Scan updates directory for valid installer
      const updatesDir = getUpdatesDir()
      const entries = await fs.readdir(updatesDir, { withFileTypes: true })
      const installerFiles = entries.filter(
        (e) =>
          e.isFile() &&
          /\.(exe|msi|dmg|pkg|appimage|deb|rpm|zip)$/i.test(e.name) &&
          // Without its recorded digest an installer cannot be installed, so don't offer it
          existsSync(path.join(updatesDir, `${e.name}${DIGEST_SUFFIX}`))
      )

      if (installerFiles.length === 0) {
        this.downloadedInstallerPath = null
        return ok(null)
      }

      let newestPath: string | null = null
      let newestMtime = 0
      let newestSize = 0

      for (const file of installerFiles) {
        const fullPath = path.join(updatesDir, file.name)
        try {
          const stat = await fs.stat(fullPath)
          if (stat.mtimeMs >= newestMtime) {
            newestMtime = stat.mtimeMs
            newestPath = fullPath
            newestSize = stat.size
          }
        } catch {
          // ignore
        }
      }

      if (newestPath) {
        this.downloadedInstallerPath = newestPath
        const filename = path.basename(newestPath)
        const version = this.extractVersionFromFilename(filename) || undefined
        const isCurrentVersion = version
          ? version === app.getVersion()
          : undefined

        return ok({
          path: newestPath,
          filename,
          sizeBytes: newestSize,
          version,
          isCurrentVersion,
        })
      }

      this.downloadedInstallerPath = null
      return ok(null)
    } catch (e: unknown) {
      const message =
        e instanceof Error ? e.message : "Failed to retrieve installer info"
      return fail({
        code: "UNKNOWN",
        message,
      })
    }
  }

  /**
   * Deletes all downloaded installer files from disk and clears cached installer reference.
   */
  public async deleteDownloadedInstaller(): Promise<Result<void>> {
    try {
      if (this.downloadedInstallerPath) {
        try {
          await fs.unlink(this.downloadedInstallerPath)
        } catch {
          // ignore if already missing
        }
        this.downloadedInstallerPath = null
      }

      const updatesDir = getUpdatesDir()
      const entries = await fs.readdir(updatesDir, { withFileTypes: true })
      for (const entry of entries) {
        if (!entry.isFile()) continue
        const filePath = path.join(updatesDir, entry.name)
        await fs.unlink(filePath).catch(() => {})
      }

      storageService.invalidateCache()
      return ok(undefined)
    } catch (e: unknown) {
      const message =
        e instanceof Error ? e.message : "Failed to delete update installer"
      return fail({
        code: "UNKNOWN",
        message,
      })
    }
  }

  public cancelDownload(): void {
    this.downloadAbortController?.abort()
  }

  /** Fetches the asset, following redirects only to trusted HTTPS hosts. */
  private async fetchAsset(url: string, signal: AbortSignal): Promise<Response> {
    let current = url
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isTrustedUpdateUrl(current)) {
        throw new Error("Update download was refused: untrusted download address")
      }
      const response = await fetch(current, {
        headers: {
          "User-Agent": "galleo-update-checker",
          Accept: "application/octet-stream, */*",
        },
        redirect: "manual",
        signal,
      })
      if (response.status < 300 || response.status >= 400) return response
      const location = response.headers.get("location")
      if (!location) break
      current = new URL(location, current).href
    }
    throw new Error("Update download was redirected too many times")
  }

  /**
   * Downloads the installer for this platform from the latest GitHub release and keeps it only
   * if it matches the SHA-256 digest GitHub publishes for the asset.
   *
   * @param {BrowserWindow} window The main Electron browser window for progress event delivery.
   * @returns {Promise<Result<string>>} The absolute path to the downloaded installer.
   */
  public async downloadUpdate(window: BrowserWindow): Promise<Result<string>> {
    if (this.downloadAbortController) {
      return fail({ code: "UNKNOWN", message: "An update download is already running" })
    }

    const controller = new AbortController()
    this.downloadAbortController = controller
    let tempPath: string | null = null
    try {
      const releaseResponse = await fetch(GITHUB_RELEASES_URL, {
        headers: {
          "User-Agent": "galleo-update-checker",
          Accept: "application/vnd.github+json",
        },
        signal: controller.signal,
      })
      if (!releaseResponse.ok) {
        throw new Error(`Failed to read the latest release (HTTP ${releaseResponse.status})`)
      }
      const release = (await releaseResponse.json()) as GitHubRelease
      const asset = this.findMatchingAsset(release.assets ?? [], process.platform, process.arch)
      if (!asset || path.basename(asset.name) !== asset.name) {
        throw new Error("The latest release has no installer for this system")
      }
      const digest = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? "")?.[1].toLowerCase()
      if (!digest) {
        throw new Error("Update refused: the release has no SHA-256 digest to verify against")
      }

      const targetPath = path.join(getUpdatesDir(), asset.name)
      tempPath = `${targetPath}.download`

      const response = await this.fetchAsset(asset.browser_download_url, controller.signal)
      if (!response.ok || !response.body) {
        throw new Error(
          `Failed to download installer (HTTP ${response.status}: ${response.statusText})`
        )
      }

      const totalBytes = parseInt(response.headers.get("content-length") ?? "0", 10)
      let receivedBytes = 0
      let lastReportedPercent = -1
      const report = (percent: number) => {
        if (window && !window.isDestroyed()) {
          window.webContents.send(IPC_CHANNELS.APP_DOWNLOAD_UPDATE_PROGRESS, percent)
        }
      }
      const hash = createHash("sha256")
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, done) {
          hash.update(chunk)
          receivedBytes += chunk.length
          if (totalBytes > 0) {
            const percent = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100))
            if (percent !== lastReportedPercent) {
              lastReportedPercent = percent
              report(percent)
            }
          }
          done(null, chunk)
        },
      })
      await pipeline(
        Readable.fromWeb(response.body as unknown as WebReadableStream),
        meter,
        createWriteStream(tempPath),
        { signal: controller.signal }
      )

      if (hash.digest("hex") !== digest) {
        throw new Error("Update refused: the downloaded file does not match its SHA-256 digest")
      }

      // Atomically move verified complete download into target path
      await fs.rename(tempPath, targetPath)
      await fs.writeFile(`${targetPath}${DIGEST_SUFFIX}`, digest, "utf-8")

      this.downloadedInstallerPath = targetPath
      await this.cleanupPreviousVersions(targetPath)
      storageService.invalidateCache()
      report(100)

      return ok(targetPath)
    } catch (e: unknown) {
      // Clean up orphaned temp file if download was interrupted or errored
      if (tempPath) {
        try {
          await fs.rm(tempPath, { force: true })
        } catch {
          // ignore cleanup error
        }
      }

      const message = controller.signal.aborted
        ? "Download cancelled"
        : e instanceof Error
          ? e.message
          : "Downloading update installer failed"
      return fail({
        code: "UNKNOWN",
        message,
      })
    } finally {
      this.downloadAbortController = null
    }
  }

  /**
   * Spawns the downloaded installer and gracefully exits the application.
   *
   * @returns {Promise<Result<void>>}
   */
  public async installUpdate(): Promise<Result<void>> {
    let installerPath = this.downloadedInstallerPath

    if (!installerPath || !existsSync(installerPath)) {
      const infoResult = await this.getDownloadedInstallerInfo()
      if (infoResult.ok && infoResult.data) {
        installerPath = infoResult.data.path
      }
    }

    if (!installerPath || !existsSync(installerPath)) {
      return fail({
        code: "UNKNOWN",
        message: "No downloaded installer is ready for installation",
      })
    }

    // Verify again right before running it: the file has been sitting on disk
    try {
      const expected = (await fs.readFile(`${installerPath}${DIGEST_SUFFIX}`, "utf-8")).trim()
      if (!expected || (await sha256OfFile(installerPath)) !== expected) {
        throw new Error("digest mismatch")
      }
    } catch {
      return fail({
        code: "UNKNOWN",
        message: "The installer could not be verified. Delete it and download the update again.",
      })
    }

    try {
      if (process.platform === "win32") {
        // Updates in place without the wizard, then opens the new version
        const spawned = spawn(installerPath, ["/S", "--updated", "--force-run"], {
          detached: true,
          stdio: "ignore",
        })
        spawned.unref()
        app.quit()
        return ok(undefined)
      } else if (process.platform === "darwin") {
        await shell.openPath(installerPath)
        app.quit()
        return ok(undefined)
      } else if (process.platform === "linux") {
        if (installerPath.endsWith(".AppImage")) {
          await fs.chmod(installerPath, 0o755)
          const spawned = spawn(installerPath, [], {
            detached: true,
            stdio: "ignore",
          })
          spawned.unref()
          app.quit()
          return ok(undefined)
        } else {
          await shell.openPath(installerPath)
          app.quit()
          return ok(undefined)
        }
      } else {
        await shell.openPath(installerPath)
        app.quit()
        return ok(undefined)
      }
    } catch (e: unknown) {
      const message =
        e instanceof Error ? e.message : "Failed to launch update installer"
      return fail({
        code: "UNKNOWN",
        message,
      })
    }
  }

  /**
   * Compares two SemVer versions to determine if the latest version is newer.
   * Correctly handles major/minor/patch segments and pre-release identifiers.
   *
   * @param {string} current The current application version.
   * @param {string} latest The latest released version.
   * @returns {boolean} True if latest is newer than current, false otherwise.
   */
  public isVersionNewer(current: string, latest: string): boolean {
    const parseVersion = (v: string) => {
      const clean = (v || "").trim().replace(/^v/i, "")
      const [core, prerelease] = clean.split("-")
      const parts = (core || "").split(".").map((p) => {
        const num = parseInt(p, 10)
        return isNaN(num) ? 0 : num
      })
      while (parts.length < 3) {
        parts.push(0)
      }
      return { parts, prerelease: prerelease ? prerelease.trim() : null }
    }

    const curr = parseVersion(current)
    const lat = parseVersion(latest)

    for (let i = 0; i < Math.max(curr.parts.length, lat.parts.length); i++) {
      const c = curr.parts[i] ?? 0
      const l = lat.parts[i] ?? 0
      if (l !== c) {
        return l > c
      }
    }

    // Core versions are equal (e.g. "1.1.0" vs "1.1.0")
    // Pre-release upgrade: 1.1.0-beta.1 -> 1.1.0 (stable is newer than pre-release)
    if (curr.prerelease && !lat.prerelease) {
      return true
    }
    // Stable compared against pre-release of same version: 1.1.0 -> 1.1.0-beta.1 (not newer)
    if (!curr.prerelease && lat.prerelease) {
      return false
    }
    // Both are pre-releases: e.g. beta.1 -> beta.2
    if (curr.prerelease && lat.prerelease) {
      return (
        lat.prerelease.localeCompare(curr.prerelease, undefined, {
          numeric: true,
        }) > 0
      )
    }

    return false
  }

  /**
   * Finds the best installer asset for the user's platform and architecture.
   *
   * @param {GitHubReleaseAsset[]} assets The list of release assets.
   * @param {string} platform The operating system platform.
   * @param {string} [arch] The operating system CPU architecture.
   * @returns {GitHubReleaseAsset | null} The matching asset object or null.
   */
  public findMatchingAsset(
    assets: GitHubReleaseAsset[],
    platform: string,
    arch: string = process.arch
  ): GitHubReleaseAsset | null {
    const isArm = arch === "arm64" || arch === "arm"

    // Filter out blockmap, yml, and checksum files
    const validAssets = assets.filter(
      (a) => !/\.(blockmap|yml|yaml|sha256|md5|sig)$/i.test(a.name)
    )

    let patterns: RegExp[] = []
    if (platform === "win32") {
      patterns = isArm
        ? [/arm64.*\.exe$/i, /arm64.*\.msi$/i, /\.exe$/i, /\.msi$/i]
        : [/(setup|x64|win).*\.exe$/i, /\.exe$/i, /\.msi$/i]
    } else if (platform === "darwin") {
      patterns = isArm
        ? [
            /arm64.*\.dmg$/i,
            /arm64.*\.pkg$/i,
            /\.dmg$/i,
            /\.pkg$/i,
            /mac\.zip$/i,
          ]
        : [/(x64|intel).*\.dmg$/i, /\.dmg$/i, /\.pkg$/i, /mac\.zip$/i]
    } else if (platform === "linux") {
      patterns = isArm
        ? [/arm64.*\.appimage$/i, /arm64.*\.deb$/i, /\.appimage$/i, /\.deb$/i]
        : [
            /(amd64|x86_64).*\.appimage$/i,
            /(amd64|x86_64).*\.deb$/i,
            /\.appimage$/i,
            /\.deb$/i,
            /\.rpm$/i,
          ]
    }

    for (const pattern of patterns) {
      const match = validAssets.find((asset) => pattern.test(asset.name))
      if (match) return match
    }

    return null
  }
}
