import { describe, it, expect } from "vitest"
import { hammingDistance, findDuplicates } from "../duplicate-logic"
import type { MediaItem } from "../../../shared/types/media"

describe("hammingDistance", () => {
  it("returns 0 for identical hex strings", () => {
    expect(hammingDistance("ffff", "ffff")).toBe(0)
    expect(hammingDistance("123456789abcdef0", "123456789abcdef0")).toBe(0)
  })

  it("calculates exact differing bit counts", () => {
    // 0000 (0x0) vs 0001 (0x1) -> 1 bit diff
    expect(hammingDistance("0", "1")).toBe(1)

    // 1010 (0xa) vs 0101 (0x5) -> 4 bits diff
    expect(hammingDistance("a", "5")).toBe(4)

    // ffff (16 set bits) vs 0000 (0 set bits) -> 16 bits diff
    expect(hammingDistance("ffff", "0000")).toBe(16)
  })

  it("returns -1 for mismatched lengths or invalid inputs", () => {
    expect(hammingDistance("ff", "fff")).toBe(-1)
    expect(hammingDistance("", "ff")).toBe(-1)
    expect(hammingDistance(null, "ff")).toBe(-1)
    expect(hammingDistance("fg", "ff")).toBe(-1) // 'g' is invalid hex
  })
})

describe("findDuplicates", () => {
  const createMockItem = (
    id: string,
    hash: string,
    score: number,
    size = 1000,
    name?: string
  ): MediaItem => ({
    id,
    path: `path/to/${name || id}.jpg`,
    name: `${name || id}.jpg`,
    size,
    extension: "jpg",
    mediaType: "photo",
    dateAdded: new Date().toISOString(),
    dateFileSystem: new Date().toISOString(),
    dateTarget: new Date().toISOString(),
    dateTargetSource: "filesystem",
    hash,
    isDuplicate: false,
    isBestInDuplicateGroup: false,
    reviewState: "pending",
    quality: {
      blurScore: 80,
      brightness: 120,
      isDark: false,
      isBlurry: false,
      isScreenshot: false,
      isSmall: false,
      compositeScore: score,
    },
  })

  it("groups items within Hamming distance threshold", async () => {
    const item1 = createMockItem("item1", "ffff", 90)
    const item2 = createMockItem("item2", "fffe", 95) // 1 bit diff (duplicate)
    const item3 = createMockItem("item3", "0000", 80) // very different

    const groups = await findDuplicates([item1, item2, item3], 4)
    expect(groups.length).toBe(1)
    expect(groups[0].items.length).toBe(2)
    expect(groups[0].items.map((i) => i.id)).toContain("item1")
    expect(groups[0].items.map((i) => i.id)).toContain("item2")
  })

  it("prevents runaway transitive chaining across loosely related items", async () => {
    // 5 items in a chain:
    // i1 (ffff) -> i2 (fffe, dist 1) -> i3 (fffc, dist 1) -> i4 (fff8, dist 1) -> i5 (fff0, dist 1) -> i6 (0000, dist 12 from i1)
    const i1 = createMockItem("i1", "ffff", 95) // anchor (best quality)
    const i2 = createMockItem("i2", "fffe", 90) // dist to i1: 1
    const i3 = createMockItem("i3", "fffc", 85) // dist to i1: 2
    const i4 = createMockItem("i4", "0000", 80) // dist to i1: 16 (completely different)

    const groups = await findDuplicates([i1, i2, i3, i4], 2)
    expect(groups.length).toBe(1)
    // i4 must NOT be included in i1's group
    expect(groups[0].items.map((i) => i.id)).toContain("i1")
    expect(groups[0].items.map((i) => i.id)).toContain("i2")
    expect(groups[0].items.map((i) => i.id)).toContain("i3")
    expect(groups[0].items.map((i) => i.id)).not.toContain("i4")
  })

  it("selects the best quality item as best in group for exact duplicates", async () => {
    const item1 = createMockItem("item1", "ffff", 80, 500, "copy") // same name, same size
    const item2 = createMockItem("item2", "fffe", 90, 500, "copy") // same name, same size
    const item3 = createMockItem("item3", "fff0", 80, 500, "copy") // same name, same size

    const groups = await findDuplicates([item1, item2, item3], 4)
    expect(groups.length).toBe(1)

    const itemsInGroup = groups[0].items
    const best = itemsInGroup.find((i) => i.isBestInDuplicateGroup)
    expect(best).not.toBeUndefined()
    expect(best!.id).toBe("item2")
  })

  it("does not set isBestInDuplicateGroup to true for similar media (different filenames)", async () => {
    const item1 = createMockItem("item1", "ffff", 80, 500, "photo1")
    const item2 = createMockItem("item2", "fffe", 90, 400, "photo2")

    const groups = await findDuplicates([item1, item2], 4)
    expect(groups.length).toBe(1)

    const itemsInGroup = groups[0].items
    const best = itemsInGroup.find((i) => i.isBestInDuplicateGroup)
    expect(best).toBeUndefined() // should not set isBestInDuplicateGroup on ingestion for similar media
  })

  it("groups byte-for-byte exact duplicates matching exactHash", async () => {
    const item1 = {
      ...createMockItem("item1", "ffff", 80, 500, "vid1"),
      exactHash: "sha256_exact_abc",
    }
    const item2 = {
      ...createMockItem("item2", "0000", 90, 500, "vid2_different_name"),
      exactHash: "sha256_exact_abc",
    }

    const groups = await findDuplicates([item1, item2], 4)
    expect(groups.length).toBe(1)
    expect(groups[0].items.length).toBe(2)
    const best = groups[0].items.find((i) => i.isBestInDuplicateGroup)
    expect(best?.id).toBe("item2")
  })

  it("selects higher resolution item as best in group when compositeScores are equal and lower-res has higher blurScore", async () => {
    const item4k: MediaItem = {
      ...createMockItem("item_4k", "ffff", 100, 4_000_000, "exact_copy"),
      exactHash: "hash_shared_exact_group",
      width: 3840,
      height: 2160,
      quality: {
        blurScore: 65,
        brightness: 120,
        isDark: false,
        isBlurry: false,
        isScreenshot: false,
        isSmall: false,
        compositeScore: 100,
      },
    }

    const item1080p: MediaItem = {
      ...createMockItem("item_1080p", "ffff", 100, 1_000_000, "exact_copy"),
      exactHash: "hash_shared_exact_group",
      width: 1920,
      height: 1080,
      quality: {
        blurScore: 90,
        brightness: 120,
        isDark: false,
        isBlurry: false,
        isScreenshot: false,
        isSmall: false,
        compositeScore: 100,
      },
    }

    const groups = await findDuplicates([item1080p, item4k], 4)
    expect(groups.length).toBe(1)
    const best = groups[0].items.find((i) => i.isBestInDuplicateGroup)
    expect(best?.id).toBe("item_4k")
  })

  it("does not group videos with significant duration mismatch despite intro pHash match", async () => {
    const video1: MediaItem = {
      ...createMockItem("video1", "ffff", 80, 500, "short_clip"),
      mediaType: "video",
      duration: 15,
    }
    const video2: MediaItem = {
      ...createMockItem("video2", "fffe", 90, 800, "long_episode"),
      mediaType: "video",
      duration: 3600,
    }

    const groups = await findDuplicates([video1, video2], 4)
    expect(groups.length).toBe(0)
  })

  it("distinguishes videos with identical intro frame 1 but different frames 2 and 3", async () => {
    // 192-char multi-frame pHash (3 x 64 chars)
    // Frame 1 matches ("ffff..."), Frames 2 and 3 differ completely
    const video1Hash = "f".repeat(64) + "a".repeat(64) + "1".repeat(64)
    const video2Hash = "f".repeat(64) + "5".repeat(64) + "9".repeat(64)

    const video1: MediaItem = {
      ...createMockItem("v1", video1Hash, 80, 500, "video_a"),
      mediaType: "video",
      duration: 60,
    }
    const video2: MediaItem = {
      ...createMockItem("v2", video2Hash, 80, 500, "video_b"),
      mediaType: "video",
      duration: 60,
    }

    // Single frame maxDistance of 4 scales to 12 bits max distance across 192 chars
    const groups = await findDuplicates([video1, video2], 4)
    expect(groups.length).toBe(0)
  })

  it("groups 4-frame multi-hash videos when quorum of keyframes (3 of 4) match within distance threshold", async () => {
    // 256-char multi-frame pHash: Frames 1, 2, 3 match ("f"), Frame 4 differs slightly (2 bits diff)
    const video1Hash = "f".repeat(64) + "f".repeat(64) + "f".repeat(64) + "f".repeat(62) + "ee"
    const video2Hash = "f".repeat(64) + "f".repeat(64) + "f".repeat(64) + "f".repeat(64)

    const video1: MediaItem = {
      ...createMockItem("v1", video1Hash, 80, 500, "video_a"),
      mediaType: "video",
      duration: 60,
    }
    const video2: MediaItem = {
      ...createMockItem("v2", video2Hash, 80, 500, "video_b"),
      mediaType: "video",
      duration: 60,
    }

    const groups = await findDuplicates([video1, video2], 4)
    expect(groups.length).toBe(1)
    expect(groups[0].items.length).toBe(2)
  })

  it("rejects 4-frame multi-hash videos when only the opening intro frame 1 matches", async () => {
    // 256-char multi-frame pHash: Frame 1 matches ("f"), Frames 2, 3, 4 differ completely
    const video1Hash = "f".repeat(64) + "a".repeat(64) + "1".repeat(64) + "3".repeat(64)
    const video2Hash = "f".repeat(64) + "5".repeat(64) + "9".repeat(64) + "7".repeat(64)

    const video1: MediaItem = {
      ...createMockItem("v1", video1Hash, 80, 500, "video_a"),
      mediaType: "video",
      duration: 60,
    }
    const video2: MediaItem = {
      ...createMockItem("v2", video2Hash, 80, 500, "video_b"),
      mediaType: "video",
      duration: 60,
    }

    const groups = await findDuplicates([video1, video2], 4)
    expect(groups.length).toBe(0)
  })

  it("handles mixed-length video hashes (256-char 4-frame vs legacy 64-char single-frame)", async () => {
    // 256-char hash with primary frame (chars 64..128) matching the 64-char hash
    const video256Hash = "0".repeat(64) + "f".repeat(64) + "0".repeat(64) + "0".repeat(64)
    const video64Hash = "f".repeat(64)

    const video1: MediaItem = {
      ...createMockItem("v1", video256Hash, 80, 500, "video_a"),
      mediaType: "video",
      duration: 60,
    }
    const video2: MediaItem = {
      ...createMockItem("v2", video64Hash, 80, 500, "video_b"),
      mediaType: "video",
      duration: 60,
    }

    const groups = await findDuplicates([video1, video2], 4)
    expect(groups.length).toBe(1)
    expect(groups[0].items.length).toBe(2)
  })

  it("finds the same photo groups with the segment index as a full pairwise scan", async () => {
    // Deterministic PRNG so the fixture is stable
    let seed = 12345
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    const randomHash = () =>
      Array.from({ length: 64 }, () => Math.floor(rand() * 16).toString(16)).join("")
    const flipBits = (hash: string, bits: number) => {
      const nibbles = hash.split("").map((c) => parseInt(c, 16))
      for (let b = 0; b < bits; b++) {
        const bit = Math.floor(rand() * 256)
        nibbles[bit >> 2] ^= 1 << (bit & 3)
      }
      return nibbles.map((v) => v.toString(16)).join("")
    }

    const photos: MediaItem[] = []
    for (let i = 0; i < 150; i++) {
      const base = randomHash()
      photos.push(createMockItem(`p${i}`, base, Math.floor(rand() * 100)))
      const variants = Math.floor(rand() * 3)
      for (let v = 0; v < variants; v++) {
        photos.push(
          createMockItem(`p${i}_v${v}`, flipBits(base, Math.floor(rand() * 24)), Math.floor(rand() * 100))
        )
      }
    }

    // Single-frame (64-nibble) video hashes use identical distance rules but always take the
    // full pairwise scan, so they serve as the reference result.
    const reference = photos.map((p) => ({ ...p, mediaType: "video" as const }))
    const toSets = (groups: Awaited<ReturnType<typeof findDuplicates>>) =>
      groups.map((g) => g.items.map((i) => i.id).sort().join(",")).sort()

    const indexed = await findDuplicates(photos, 18)
    const brute = await findDuplicates(reference, 18)
    expect(indexed.length).toBeGreaterThan(0)
    expect(toSets(indexed)).toEqual(toSets(brute))
  })
})
