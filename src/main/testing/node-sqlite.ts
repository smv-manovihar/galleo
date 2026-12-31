/**
 * better-sqlite3 is built for Electron's ABI and cannot load under Vitest, so tests run the real
 * schema, migrations and queries on Node's built-in SQLite through the same small API.
 */
const { DatabaseSync } = process.getBuiltinModule("node:sqlite")

export default class NodeSqliteDatabase {
  private db
  private depth = 0

  constructor(filename: string) {
    this.db = new DatabaseSync(filename)
  }

  pragma(source: string, options?: { simple?: boolean }) {
    const rows = this.db.prepare(`PRAGMA ${source}`).all() as Record<string, unknown>[]
    return options?.simple ? Object.values(rows[0] ?? {})[0] : rows
  }

  exec(sql: string) {
    this.db.exec(sql)
  }

  prepare(sql: string) {
    const statement = this.db.prepare(sql)
    statement.setAllowUnknownNamedParameters?.(true)
    return statement
  }

  transaction<A extends unknown[]>(fn: (...args: A) => void) {
    return (...args: A) => {
      const savepoint = `t${this.depth++}`
      this.db.exec(`SAVEPOINT ${savepoint}`)
      try {
        fn(...args)
        this.db.exec(`RELEASE ${savepoint}`)
      } catch (e) {
        this.db.exec(`ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`)
        throw e
      } finally {
        this.depth--
      }
    }
  }

  close() {
    this.db.close()
  }
}
