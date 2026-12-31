import { toCanonicalPath } from "./paths"

// A fixed host keeps Chromium from reading the first folder (or drive letter) as a lower-cased host name
const MEDIA_PREFIX = "media://local"

export function toMediaUrl(filePath: string, width?: number): string {
  if (!filePath) return ""
  let url = filePath
  if (!filePath.startsWith("media:")) {
    const encoded = toCanonicalPath(filePath)
      .split("/")
      .map((segment) => encodeURIComponent(segment).replace(/%3A/g, ":"))
      .join("/")
    url = `${MEDIA_PREFIX}${encoded.startsWith("/") ? "" : "/"}${encoded}`
  }
  if (width && width > 0) {
    url += `${url.includes("?") ? "&" : "?"}w=${width}`
  }
  return url
}

/** Inverse of toMediaUrl. Throws on a malformed URL. */
export function fromMediaUrl(url: string): string {
  const pathname = decodeURIComponent(new URL(url).pathname)
  return /^\/[a-zA-Z]:/.test(pathname) ? pathname.slice(1) : pathname
}
