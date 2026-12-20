import { parentPort } from "worker_threads"
import { decodeHeifFile } from "../infrastructure/heif-decoder"

if (!parentPort) {
  throw new Error("heif-worker must be run as a Worker Thread")
}

const port = parentPort

port.on("message", async ({ id, filePath }: { id: number; filePath: string }) => {
  try {
    const { width, height, data } = await decodeHeifFile(filePath)
    // The pixel array owns its whole buffer, so it can be transferred instead of copied
    port.postMessage({ id, ok: true, width, height, data: data.buffer }, [data.buffer])
  } catch (e: unknown) {
    port.postMessage({ id, ok: false, message: e instanceof Error ? e.message : String(e) })
  }
})
