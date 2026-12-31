import fs from "fs"
import path from "path"
import { Worker } from "worker_threads"
import { findDuplicates, type DuplicateGroup } from "../core/duplicate-logic"
import type { MediaItem } from "../../shared/types/media"

/**
 * Groups duplicates in a worker thread so the main process stays responsive on large libraries.
 * Without a built worker file (tests) the grouping runs on the calling thread.
 */
export function findDuplicatesOffThread(
  items: MediaItem[],
  maxDistance: number
): Promise<DuplicateGroup[]> {
  const workerPath = path.join(import.meta.dirname, "duplicate-worker.js")
  if (!fs.existsSync(workerPath)) return findDuplicates(items, maxDistance)

  return new Promise((resolve, reject) => {
    const worker = new Worker(workerPath, { workerData: { items, maxDistance } })
    worker.once("message", resolve)
    worker.once("error", reject)
    worker.once("exit", (code) => reject(new Error(`Duplicate worker exited with code ${code}`)))
  })
}
