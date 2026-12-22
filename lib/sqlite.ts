import { DatabaseSync } from "node:sqlite"

export interface SqliteStatement {
  get(...params: unknown[]): Record<string, unknown> | undefined
  all(...params: unknown[]): Record<string, unknown>[]
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint }
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement
  exec(sql: string): void
  close(): void
}

type DatabaseConstructor = new (path: string, options?: Record<string, unknown>) => SqliteDatabase

let cachedConstructor: DatabaseConstructor | undefined

async function getDatabaseConstructor(): Promise<DatabaseConstructor> {
  if (cachedConstructor) {
    return cachedConstructor
  }

  let loaded: unknown
  try {
    const bun = await import("bun:sqlite")
    loaded = bun.Database
  } catch {
    const node = await import("node:sqlite")
    loaded = node.DatabaseSync
  }

  cachedConstructor = loaded as unknown as DatabaseConstructor
  return cachedConstructor
}

export async function openDatabase(path: string): Promise<SqliteDatabase> {
  const Database = await getDatabaseConstructor()
  return new Database(path)
}

export function json(value: unknown): string {
  return JSON.stringify(value, (_key, value) => (typeof value === "bigint" ? value.toString() : value), 2)
}

export function quoteIdentifier(identifier: string): string {
  return `"${identifier.replaceAll(/"/g, '""')}"`
}

export function assertSingleStatement(sql: string): void {
  const stripped = stripSqlLiteralsAndComments(sql)
  const nonEmpty = stripped.split(";").filter((part) => part.trim() !== "")
  if (nonEmpty.length !== 1) {
    throw new Error("执行语句必须为一条 SQL 语句，不允许一次提交多条语句。")
  }
}

export function assertReadOnlySql(sql: string): void {
  const stripped = stripSqlLiteralsAndComments(sql)
  const trimmed = stripped.trimStart()
  if (!/^(SELECT|WITH|EXPLAIN)\b/i.test(trimmed)) {
    throw new Error("只读查询只允许 SELECT / WITH / EXPLAIN 开头。如需写入或建表，请使用 execute。")
  }
  if (/\b(INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|ATTACH|DETACH|VACUUM|REINDEX|PRAGMA)\b/i.test(stripped)) {
    throw new Error("只读查询中不允许出现写入或修改结构的语句。如需执行，请使用 execute。")
  }
}

export function stripSqlLiteralsAndComments(sql: string): string {
  let out = ""
  let i = 0
  while (i < sql.length) {
    const ch = sql[i]

    if (ch === "-" && sql[i + 1] === "-") {
      while (i < sql.length && sql[i] !== "\n") {
        i++
      }
      out += " "
      continue
    }

    if (ch === "/" && sql[i + 1] === "*") {
      i += 2
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) {
        i++
      }
      if (i < sql.length) i += 2
      out += " "
      continue
    }

    if (ch === "'") {
      i++
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      out += "''"
      continue
    }

    if (ch === '"') {
      i++
      while (i < sql.length) {
        if (sql[i] === '"') {
          if (sql[i + 1] === '"') {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      out += '""'
      continue
    }

    if (ch === "`") {
      i++
      while (i < sql.length) {
        if (sql[i] === "`") {
          if (sql[i + 1] === "`") {
            i += 2
            continue
          }
          i++
          break
        }
        i++
      }
      out += "``"
      continue
    }

    if (ch === "[") {
      i++
      while (i < sql.length && sql[i] !== "]") {
        i++
      }
      i++
      out += "[]"
      continue
    }

    out += ch
    i++
  }
  return out
}
