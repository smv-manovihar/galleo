/** The stored form of a media path: forward slashes. OS paths are built only at the file-system boundary. */
export function toCanonicalPath(filePath: string): string {
  return filePath.replace(/\\/g, "/")
}

/** Case-insensitive comparison key, also the input of a media id. */
export function pathKey(filePath: string): string {
  return toCanonicalPath(filePath).toLowerCase()
}
