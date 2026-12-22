import { copyFileSync, existsSync, mkdirSync, readdirSync, unlinkSync } from "node:fs"
import { join, resolve } from "node:path"
import { homedir } from "node:os"
import { openDatabase, assertReadOnlySql, assertSingleStatement, stripSqlLiteralsAndComments, json } from "./sqlite.ts"
import {
  MEMORY_DATABASE_NAME,
  normalizeDatabaseName,
  resolveDatabasePath,
  isMemoryDatabase,
} from "./paths.ts"
import { ensureRegistry, getDatabaseRecord, upsertDatabase, writeAstralMd, allDatabaseRecords, type DatabaseRecord } from "./registry.ts"
import { readTables } from "./schema.ts"

export async function ensureAstral(): Promise<void> {
  mkdirSync(astralRoot(), { recursive: true })
  // 默认数据库与笔记文件在首次加载时初始化；这里只保证目录存在。
}

function astralRoot(): string {
  const override = process.env.ASTRAL_HOME?.trim()
  return override ? resolve(override) : resolve(homedir(), ".Astral")
}

export interface CreateDatabaseInput {
  database: string
  purpose: string
  usage: string
  schema: string
  seedSql?: string
  overwrite?: boolean
}

export interface ListDatabaseInput {}

export interface AdoptDatabaseInput {
  database: string
  purpose: string
  usage: string
}

export interface SchemaDatabaseInput {
  database: string
}

export interface QueryDatabaseInput {
  database: string
  sql: string
  params?: unknown[]
  limit?: number
}

export interface ExecuteDatabaseInput {
  database: string
  sql: string
  params?: unknown[]
}

export async function createDatabase(input: CreateDatabaseInput): Promise<{ ok: true; action: "created" | "overwritten"; path: string; tables: Awaited<ReturnType<typeof readTables>>; record: DatabaseRecord }> {
  const name = normalizeDatabaseName(input.database)
  if (name.toLowerCase() === MEMORY_DATABASE_NAME.toLowerCase()) {
    throw new Error("Memory 是内置数据库，请使用 astral_memory 工具操作，不要重复创建。")
  }

  const purpose = String(input.purpose ?? "").trim()
  const usage = String(input.usage ?? "").trim()
  const schema = String(input.schema ?? "").trim()
  if (!purpose) throw new Error("purpose 不能为空")
  if (!usage) throw new Error("usage 不能为空")
  if (!schema) throw new Error("schema 不能为空")

  const { path } = resolveDatabasePath(name)
  const existedBefore = existsSync(path)
  let backupPath: string | undefined

  if (existedBefore) {
    if (!(input.overwrite === true)) {
      throw new Error(`数据库已存在：${path}，如需覆盖请将 overwrite 设为 true。`)
    }
    backupPath = `${path}.bak-${Date.now()}`
    copyFileSync(path, backupPath)
  }

  let createdNew = !existedBefore
  let db: Awaited<ReturnType<typeof openDatabase>> | undefined

  try {
    db = await openDatabase(path)
    db.exec(schema)
    if (input.seedSql) {
      db.exec(input.seedSql)
    }
  } catch (error) {
    try { db?.close() } catch {}
    if (createdNew) {
      try { unlinkSync(path) } catch {}
    } else if (backupPath) {
      try { copyFileSync(backupPath, path) } catch {}
    }
    throw error
  } finally {
    try { db?.close() } catch {}
  }

  const tables = await readTables(path)
  const nowString = new Date().toISOString()

  upsertDatabase({
    name,
    file: `${name}.db`,
    purpose,
    usage,
    schema,
    tables,
    createdAt: existedBefore ? (getDatabaseRecord(name)?.createdAt ?? nowString) : nowString,
    updatedAt: nowString,
  })
  writeAstralMd()

  return { ok: true, action: createdNew ? "created" : "overwritten", path, tables, record: getDatabaseRecord(name) as DatabaseRecord }
}

export async function adoptDatabase(input: AdoptDatabaseInput): Promise<{ ok: true; path: string; tables: Awaited<ReturnType<typeof readTables>>; record: DatabaseRecord }> {
  const name = normalizeDatabaseName(input.database)
  if (name.toLowerCase() === MEMORY_DATABASE_NAME.toLowerCase()) {
    throw new Error("Memory 是内置数据库，已经登记，请使用 astral_memory 工具操作。")
  }

  const purpose = String(input.purpose ?? "").trim()
  const usage = String(input.usage ?? "").trim()
  if (!purpose) throw new Error("purpose 不能为空")
  if (!usage) throw new Error("usage 不能为空")

  const { path } = resolveDatabasePath(name)
  if (!existsSync(path)) {
    throw new Error(`数据库文件不存在：${path}`)
  }
  if (getDatabaseRecord(name)) {
    throw new Error(`数据库已登记：${name}`)
  }

  const tables = await readTables(path)
  const nowString = new Date().toISOString()

  upsertDatabase({
    name,
    file: `${name}.db`,
    purpose,
    usage,
    schema: undefined,
    tables,
    createdAt: nowString,
    updatedAt: nowString,
  })
  writeAstralMd()

  return { ok: true, path, tables, record: getDatabaseRecord(name) as DatabaseRecord }
}

export async function listDatabases(): Promise<{ ok: true; root: string; databases: DatabaseRecord[]; unmanaged: Array<{ name: string; file: string }> }> {
  const root = astralRoot()
  mkdirSync(root, { recursive: true })
  ensureRegistry()
  const records = allDatabaseRecords()

  const registered = new Set(records.map((record) => record.name.toLowerCase()))
  const unmanaged: Array<{ name: string; file: string }> = []
  try {
    for (const file of readdirSync(root)) {
      if (!file.toLowerCase().endsWith(".db")) continue
      const name = file.slice(0, -3)
      if (!registered.has(name.toLowerCase())) {
        unmanaged.push({ name, file: join(root, file) })
      }
    }
  } catch {}

  const databases = records.map((record) => ({
    ...record,
    exists: existsSync(resolve(root, record.file)),
  }))

  return { ok: true, root, databases, unmanaged }
}

export async function schemaDatabase(input: SchemaDatabaseInput): Promise<{ ok: true; database: string; tables: Awaited<ReturnType<typeof readTables>> }> {
  const record = resolveRecord(input.database)
  const tables = await readTables(resolve(astralRoot(), record.file))
  return { ok: true, database: record.name, tables }
}

export async function queryDatabase(input: QueryDatabaseInput): Promise<{ ok: true; database: string; sql: string; rowCount: number; rows: unknown[]; truncated: boolean }> {
  const record = resolveRecord(input.database)
  const sql = String(input.sql ?? "").trim()
  if (!sql) throw new Error("sql 不能为空")
  assertReadOnlySql(sql)

  const params = normalizeParams(input.params)
  const limit = normalizeLimit(input.limit, 200, 1000)

  const db = await openDatabase(resolve(astralRoot(), record.file))
  try {
    const rows = db.prepare(sql).all(...params)
    const truncated = rows.length > limit
    return { ok: true, database: record.name, sql, rowCount: rows.length, rows: truncated ? rows.slice(0, limit) : rows, truncated }
  } finally {
    db.close()
  }
}

export async function executeDatabase(input: ExecuteDatabaseInput): Promise<{ ok: true; database: string; sql: string; changes: number; lastInsertRowid: number | bigint; refreshed: boolean }> {
  const record = resolveRecord(input.database)

  if (isMemoryDatabase(record.name)) {
    throw new Error("Memory.db 只能通过 astral_memory 工具修改，不允许直接执行写入或变更结构的 SQL。")
  }

  const sql = String(input.sql ?? "").trim()
  if (!sql) throw new Error("sql 不能为空")
  assertSingleStatement(sql)

  const stripped = stripSqlLiteralsAndComments(sql)
  if (/\b(ATTACH|DETACH)\b/i.test(stripped)) {
    throw new Error("不允许 ATTACH/DETACH 外部数据库，所有操作必须限制在 .Astral 目录内。")
  }

  const params = normalizeParams(input.params)

  const db = await openDatabase(resolve(astralRoot(), record.file))
  try {
    const result = db.prepare(sql).run(...params)
    const changes = Number(result.changes ?? 0)
    const lastInsertRowid = result.lastInsertRowid

    let refreshed = false
    if (/\b(CREATE|ALTER|DROP)\b/i.test(stripped)) {
      const tables = await readTables(resolve(astralRoot(), record.file))
      const existing = getDatabaseRecord(record.name)
      const previousSchema = existing?.schema
      const newSchema = previousSchema ? `${previousSchema.trim()}\n\n-- 后续变更\n${sql.trim()}` : sql.trim()
      upsertDatabase({
        ...existing,
        schema: newSchema,
        tables,
        updatedAt: new Date().toISOString(),
      })
      writeAstralMd()
      refreshed = true
    }

    return { ok: true, database: record.name, sql, changes, lastInsertRowid, refreshed }
  } finally {
    db.close()
  }
}

export async function astralStatus(): Promise<{ ok: true; root: string; initialized: boolean; databases: DatabaseRecord[]; memoryCount: number; noteCount: number }> {
  mkdirSync(astralRoot(), { recursive: true })
  await ensureRegistryAndDefaults()

  const root = astralRoot()
  const records = allDatabaseRecords()
  const databases = records.map((record) => ({
    ...record,
    exists: existsSync(resolve(root, record.file)),
  }))

  let memoryCount = 0
  const memoryRecord = getDatabaseRecord(MEMORY_DATABASE_NAME)
  if (memoryRecord && existsSync(resolve(root, memoryRecord.file))) {
    const db = await openDatabase(resolve(root, memoryRecord.file))
    try {
      const row = db.prepare("SELECT COUNT(*) AS c FROM memories").get() as { c: number }
      memoryCount = Number(row.c ?? 0)
    } finally {
      db.close()
    }
  }

  const notes = parseNoteCount(resolve(root, "note.md"))

  return { ok: true, root, initialized: true, databases, memoryCount, noteCount: notes }
}

async function ensureRegistryAndDefaults(): Promise<void> {
  // 依赖 memory.ts/notes.ts 的初始化由插件 setup 完成；这里只保证注册表存在。
  ensureRegistry()
}

function resolveRecord(database: string): DatabaseRecord {
  const name = normalizeDatabaseName(database)
  const record = getDatabaseRecord(name)
  if (!record) {
    const path = resolve(astralRoot(), `${name}.db`)
    if (existsSync(path)) {
      throw new Error(`数据库文件存在但未登记：${name}，请使用 astral_database 的 adopt 动作先登记。`)
    }
    throw new Error(`数据库不存在：${name}`)
  }
  return record
}

function normalizeParams(params: unknown[] | undefined): unknown[] {
  if (!params) return []
  return params.map((value) => (value === undefined ? null : value))
}

function normalizeLimit(value: unknown, defaultValue: number, maxValue: number): number {
  const limit = value === undefined ? defaultValue : Number(value)
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1) {
    throw new Error(`limit 必须是 1 到 ${maxValue} 之间的整数`)
  }
  return Math.min(limit, maxValue)
}

function parseNoteCount(path: string): number {
  try {
    const content = readFileSync(path, "utf8")
    let count = 0
    for (const line of content.split(/\r?\n/)) {
      if (/^\s*- \[[ xX]\]\s+/.test(line)) count++
    }
    return count
  } catch {
    return 0
  }
}
