import fs from "fs/promises"
import path from "path"
import { Worker } from "worker_threads"
import decode from "heic-decode"

export interface DecodedHeif {
  width: number
  height: number
  /** RGBA, 4 channels, sized exactly width * height * 4 */
  data: Uint8ClampedArray<ArrayBuffer>
}

type WorkerReply =
  | { id: number; ok: true; width: number; height: number; data: ArrayBuffer }
  | { id: number; ok: false; message: string }

interface PendingDecode {
  resolve: (value: DecodedHeif) => void
  reject: (reason: Error) => void
}

const HEIF_EXTENSIONS = new Set([".heic", ".heif"])

/**
 * The bundled libvips only has the AV1 HEIF decoder, so HEVC-coded .heic/.heif files (every iPhone photo)
 * must be decoded by libheif's WASM build instead.
 */
export function isHeifPath(filePath: string): boolean {
  return HEIF_EXTENSIONS.has(path.extname(filePath).toLowerCase())
}

/** Decodes on the calling thread; a 12 MP photo blocks it for ~400 ms. */
export async function decodeHeifFile(filePath: string): Promise<DecodedHeif> {
  return decode({ buffer: await fs.readFile(filePath) })
}

// One worker: WASM decoding is single-threaded and each decode holds ~100 MB, so requests queue instead of
// multiplying peak memory.
let worker: Worker | null = null
let nextId = 0
const pending = new Map<number, PendingDecode>()

function failAll(error: Error): void {
  for (const request of pending.values()) request.reject(error)
  pending.clear()
  worker = null
}

function getWorker(): Worker {
  if (worker) return worker

  const spawned = new Worker(path.join(__dirname, "heif-worker.js"))
  spawned.on("message", (reply: WorkerReply) => {
    const request = pending.get(reply.id)
    if (!request) return
    pending.delete(reply.id)
    // An idle worker must not keep the process alive
    if (pending.size === 0) spawned.unref()
    if (reply.ok) {
      request.resolve({ width: reply.width, height: reply.height, data: new Uint8ClampedArray(reply.data) })
    } else {
      request.reject(new Error(reply.message))
    }
  })
  spawned.on("error", (err) => failAll(err))
  spawned.on("exit", (code) => failAll(new Error(`HEIF worker exited with code ${code}`)))

  worker = spawned
  return spawned
}

/** Decodes in a worker thread so the main process event loop stays responsive. */
export function decodeHeif(filePath: string): Promise<DecodedHeif> {
  return new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    const active = getWorker()
    active.ref()
    active.postMessage({ id, filePath })
  })
}
