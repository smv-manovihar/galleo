import { parentPort, workerData } from "worker_threads"
import { findDuplicates } from "../core/duplicate-logic"

if (!parentPort) {
  throw new Error("duplicate-worker must be run as a Worker Thread")
}

const port = parentPort

findDuplicates(workerData.items, workerData.maxDistance).then((groups) => port.postMessage(groups))
