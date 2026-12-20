import type { MediaItem } from "../../shared/types/media"

type ReviewState = MediaItem["reviewState"]

const MONTHS = [
  ["january", "jan"],
  ["february", "feb"],
  ["march", "mar"],
  ["april", "apr"],
  ["may", "may"],
  ["june", "jun"],
  ["july", "jul"],
  ["august", "aug"],
  ["september", "sep", "sept"],
  ["october", "oct"],
  ["november", "nov"],
  ["december", "dec"],
]

type Facet = (item: MediaItem, reviewState: ReviewState) => boolean

const longEdge = (item: MediaItem) => Math.max(item.width ?? 0, item.height ?? 0)

const PROPERTY_FACETS: Array<[string[], Facet]> = [
  [["photo", "photos", "image", "images", "picture", "pictures", "pic", "pics"], (i) => i.mediaType === "photo"],
  [["video", "videos", "clip", "clips", "movie", "movies"], (i) => i.mediaType === "video"],
  [["blurry", "blur", "blurred"], (i) => i.quality?.isBlurry === true],
  [["dark", "underexposed"], (i) => i.quality?.isDark === true],
  [["screenshot", "screenshots"], (i) => i.quality?.isScreenshot === true],
  [["small", "tiny", "lowres"], (i) => i.quality?.isSmall === true],
  [["duplicate", "duplicates", "dup", "dups", "dupe", "dupes", "copy", "copies"], (i) => i.isDuplicate],
  [["good", "best", "sharp"], (i) => (i.quality?.compositeScore ?? 0) >= 70],
  [["bad", "poor"], (i) => i.quality !== undefined && i.quality.compositeScore < 50],
  [["portrait", "vertical"], (i) => (i.height ?? 0) > (i.width ?? 0)],
  [["landscape", "horizontal"], (i) => (i.width ?? 0) > (i.height ?? 0)],
  [["square"], (i) => !!i.width && i.width === i.height],
  [["4k", "uhd"], (i) => longEdge(i) >= 3840],
  [["hd", "1080p"], (i) => longEdge(i) >= 1920],
]

// Review state comes from this session's decisions, so queries using these need them passed in
const REVIEW_FACETS: Array<[string[], Facet]> = [
  [["kept", "keep", "keeper", "keepers"], (_i, s) => s === "keep"],
  [["deleted", "delete", "trash", "trashed", "marked"], (_i, s) => s === "delete"],
  [["pending", "unreviewed"], (_i, s) => s === "pending" || s === "skipped"],
]

const FACET_BY_WORD = new Map<string, Facet>()
for (const [words, facet] of [...PROPERTY_FACETS, ...REVIEW_FACETS]) {
  for (const word of words) FACET_BY_WORD.set(word, facet)
}
const REVIEW_WORDS = new Set(REVIEW_FACETS.flatMap(([words]) => words))

export interface SearchTerm {
  text: string
  negate: boolean
  facet?: Facet
}

/** Splits a query into terms; a leading "-" excludes matches ("beach -blurry") */
export function parseSearchQuery(query: string): SearchTerm[] {
  const terms: SearchTerm[] = []
  for (const raw of query.toLowerCase().split(/\s+/)) {
    const negate = raw.length > 1 && raw.startsWith("-")
    const text = negate ? raw.slice(1) : raw
    if (!text) continue
    terms.push({ text, negate, facet: FACET_BY_WORD.get(text) })
  }
  return terms
}

/** Whether the query refers to review state, which depends on this session's decisions */
export function searchUsesReviewState(query: string): boolean {
  return parseSearchQuery(query).some((term) => REVIEW_WORDS.has(term.text))
}

const searchTextCache = new WeakMap<MediaItem, string>()

/**
 * Everything a term can match as text: name, folder path, extension and the date written several
 * ways ("2024", "2024-05", "2024-05-17", "may"). Built once per item object.
 */
function getSearchText(item: MediaItem): string {
  let text = searchTextCache.get(item)
  if (text !== undefined) return text

  const parts = [item.name, item.path.replace(/\\/g, "/"), item.extension]
  const day = (item.dateTarget || item.dateAdded || "").slice(0, 10)
  if (/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    parts.push(day, day.slice(0, 7), day.slice(0, 4), ...(MONTHS[Number(day.slice(5, 7)) - 1] ?? []))
  }
  text = parts.join(" ").toLowerCase()
  searchTextCache.set(item, text)
  return text
}

/**
 * An item matches when every term matches, in any order. A term matches its text anywhere in the
 * item's search text, or a property it names ("video", "blurry", "kept", "portrait", "4k").
 */
export function matchesSearch(item: MediaItem, terms: SearchTerm[], reviewState: ReviewState): boolean {
  const text = getSearchText(item)
  for (const term of terms) {
    const hit = text.includes(term.text) || (term.facet !== undefined && term.facet(item, reviewState))
    if (hit === term.negate) return false
  }
  return true
}
