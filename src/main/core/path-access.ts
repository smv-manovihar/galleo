import path from "path"

/** Whether `child` is `parent` or lies below it. Both must be absolute paths; ".." cannot escape. */
export function isPathWithin(child: string, parent: string): boolean {
  if (!path.isAbsolute(child) || !path.isAbsolute(parent)) return false
  const fold = (p: string) =>
    process.platform === "darwin" ? path.resolve(p).toLowerCase() : path.resolve(p)
  const relative = path.relative(fold(parent), fold(child))
  return (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}
