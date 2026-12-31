import crypto from "crypto"
import { pathKey } from "../../shared/paths"

/** Deterministic id of a media file, derived from its path. The scanner and organize must agree on it. */
export function mediaIdForPath(filePath: string): string {
  return crypto.createHash("sha256").update(pathKey(filePath)).digest("hex")
}
