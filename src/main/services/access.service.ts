import { SettingsRepository } from "../repositories/settings.repository"
import { MediaRepository } from "../repositories/media.repository"
import { isPathWithin } from "../core/path-access"

/**
 * Decides which paths a renderer request may touch: folders the user chose (library roots,
 * the organize destination, anything picked in a folder dialog) and indexed library files.
 */
export class AccessService {
  private settingsRepository = new SettingsRepository()
  private mediaRepository = new MediaRepository()
  private pickedFolders = new Set<string>()

  public addPickedFolder(folderPath: string): void {
    this.pickedFolders.add(folderPath)
  }

  public isInChosenFolder(filePath: string): boolean {
    const { roots, destination, appTrashPath } = this.settingsRepository.getSettings().folders
    return [...roots.map((r) => r.path), destination, appTrashPath, ...this.pickedFolders].some(
      (folder) => folder && isPathWithin(filePath, folder)
    )
  }

  public isAllowed(filePath: string): boolean {
    return this.isInChosenFolder(filePath) || this.mediaRepository.hasPath(filePath)
  }
}

export const accessService = new AccessService()
