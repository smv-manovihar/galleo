/**
 * Returns a runner that executes at most `max` tasks at once; extra tasks wait in FIFO order.
 * A finishing task hands its slot straight to the next waiter, so the limit is never exceeded.
 */
export function createLimiter(max: number) {
  let active = 0
  const waiters: Array<() => void> = []

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active < max) {
      active++
    } else {
      await new Promise<void>((resolve) => waiters.push(resolve))
    }
    try {
      return await task()
    } finally {
      const next = waiters.shift()
      if (next) {
        next()
      } else {
        active--
      }
    }
  }
}
