import type { MediaItem } from "../../../../shared/types/media"

/**
 * Deterministic library of photos and videos with families of near-identical hashes whose bit
 * distances sit just below, at and just above `radius`.
 */
export function generateItems(count: number, seed: number, radius: number): MediaItem[] {
  let state = seed * 2654435761
  const random = () => {
    state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x6d2b79f5) | 0
    return (state >>> 0) / 4294967296
  }
  const int = (max: number) => Math.floor(random() * max)
  const hex = (length: number) => Array.from({ length }, () => int(16).toString(16)).join("")
  /** Flips exactly `bits` distinct bits in one 64-nibble frame */
  const flip = (hash: string, bits: number, frame: number) => {
    const nibbles = hash.split("").map((c) => parseInt(c, 16))
    const picked = new Set<number>()
    while (picked.size < Math.min(bits, 256)) picked.add(int(256))
    for (const bit of picked) {
      const at = frame * 64 + (bit >> 2)
      if (at < nibbles.length) nibbles[at] ^= 1 << (bit & 3)
    }
    return nibbles.map((v) => v.toString(16)).join("")
  }

  const items: MediaItem[] = []
  let family: { hash: string; type: "photo" | "video"; duration?: number; exact: string } | null = null
  for (let i = 0; i < count; i++) {
    const startsFamily = !family || random() < 0.45
    if (startsFamily) {
      const type = random() < 0.25 ? "video" : "photo"
      const length = type === "video" ? [64, 128, 192][int(3)] : 64
      const special = random()
      family = {
        hash: special < 0.02 ? "0".repeat(length) : special < 0.04 ? "" : hex(length),
        type,
        duration: type === "video" && random() < 0.9 ? 5 + int(200) : undefined,
        exact: hex(12),
      }
    }
    const base = family!
    let hash = base.hash
    if (!startsFamily && hash) {
      const bits = Math.max(0, radius + [-radius, -1, 0, 0, 1, 2, Math.ceil(radius / 2)][int(7)])
      for (let frame = 0; frame < hash.length / 64; frame++) hash = flip(hash, bits, frame)
      if (base.type === "video" && random() < 0.15) hash = hash.slice(0, 64)
    }
    const durationShift = [0, 1, 2, 3, base.duration ? base.duration * 0.08 : 0][int(5)]
    items.push({
      id: `item-${seed}-${i}`,
      path: `/library/item-${i}`,
      name: random() < 0.1 ? "copy.jpg" : `item-${i}.jpg`,
      size: 1000 + int(4),
      extension: "jpg",
      mediaType: base.type,
      width: 100 + int(3),
      height: 100,
      duration: base.duration === undefined ? undefined : base.duration + durationShift,
      hash: hash || undefined,
      exactHash: !startsFamily && random() < 0.08 ? base.exact : random() < 0.5 ? hex(12) : undefined,
      quality: {
        blurScore: int(3),
        brightness: 100,
        isDark: false,
        isBlurry: false,
        isScreenshot: false,
        isSmall: false,
        compositeScore: 50 + int(5),
      },
      dateAdded: "2024-01-01T00:00:00.000Z",
      dateFileSystem: "2024-01-01T00:00:00.000Z",
      dateTarget: "2024-01-01T00:00:00.000Z",
      dateTargetSource: "filesystem",
      isDuplicate: false,
      isBestInDuplicateGroup: false,
      reviewState: "pending",
    })
  }
  return items
}
