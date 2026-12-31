import { describe, it, expect, vi, beforeEach } from "vitest"
import type { AppSettings } from "../../../shared/types/settings"
import { SettingsService } from "../settings.service"

const repo = vi.hoisted(() => ({
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  recalibrateQualityThresholds: vi.fn(),
}))

vi.mock("electron", () => ({ nativeTheme: { themeSource: "system" } }))

vi.mock("../../repositories/settings.repository", () => ({
  SettingsRepository: class {
    getSettings = repo.getSettings
    saveSettings = repo.saveSettings
  },
}))

vi.mock("../../repositories/media.repository", () => ({
  MediaRepository: class {
    recalibrateQualityThresholds = repo.recalibrateQualityThresholds
  },
}))

vi.mock("../../infrastructure/file-system", () => ({
  fileExists: vi.fn().mockResolvedValue(true),
}))

function makeSettings(blurThreshold: number, darknessThreshold: number, theme = "dark"): AppSettings {
  return {
    folders: { roots: [], destinationMode: "default", destination: "" },
    quality: { blurThreshold, darknessThreshold },
    ui: { theme },
  } as unknown as AppSettings
}

describe("SettingsService.saveSettings", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("skips the library-wide quality recalibration when thresholds are unchanged", async () => {
    repo.getSettings.mockReturnValue(makeSettings(15, 25, "light"))

    const res = await new SettingsService().saveSettings(makeSettings(15, 25, "dark"))

    expect(res.ok).toBe(true)
    expect(repo.saveSettings).toHaveBeenCalledTimes(1)
    expect(repo.recalibrateQualityThresholds).not.toHaveBeenCalled()
  })

  it("recalibrates quality flags when a threshold changes", async () => {
    repo.getSettings.mockReturnValue(makeSettings(15, 25))

    await new SettingsService().saveSettings(makeSettings(20, 25))

    expect(repo.recalibrateQualityThresholds).toHaveBeenCalledWith(
      { blurThreshold: 20, darknessThreshold: 25 },
      25
    )
  })
})
