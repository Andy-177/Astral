import { existsSync, mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { homedir } from "node:os"
import { openDatabase } from "./sqlite.ts"
import { MEMORY_DATABASE_NAME, normalizeDatabaseName } from "./paths.ts"
import {
  ensureRegistry,
  getDatabaseRecord,
  upsertDatabase,
  writeAstralMd,
  type DatabaseRecord,
} from "./registry.ts"
import { readTables } from "./schema.ts"

export const MEMORY_DATABASE_FILE = `${normalizeDatabaseName(MEMORY_DATABASE_NAME)}.db`

export const MEMORY_PURPOSE =
  "存放 Astral 认为值得长期保留的个人信息、偏好、目标、习惯和重要上下文，方便以后读取和复用。"

export const MEMORY_USAGE =
  "使用 astral_memory 工具的 add/search/list/update/remove 操作记忆。写入前先判断是否值得保留，不要原文存入密码、密钥或令牌；敏感信息仅在用户明确要求时保留，并提醒用户本地保护。"

export const MEMORY_SCHEMA = `
CREATE TABLE IF NOT EXISTS memories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT UNIQUE,
  content TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  tags TEXT NOT NULL DEFAULT '',
  importance INTEGER NOT NULL DEFAULT 3 CHECK (importance BETWEEN 1 AND 5),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memories_category ON memories(category);
CREATE INDEX IF NOT EXISTS idx_memories_updated ON memories(updated_at);
`

function astralRoot(): string {
  const override = process.env.ASTRAL_HOME?.trim()
  return override ? resolve(override) : resolve(homedir(), ".Astral")
}

export async function ensureMemoryDatabase(): Promise<{ path: string; created: boolean }> {
  const root = astralRoot()
  mkdirSync(root, { recursive: true })
  const path = join(root, MEMORY_DATABASE_FILE)
  const existed = existsSync(path)

  const db = await openDatabase(path)
  try {
    db.exec(MEMORY_SCHEMA)
  } finally {
    db.close()
  }

  const tables = await readTables(path)
  const nowString = new Date().toISOString()
  const existing = getDatabaseRecord(MEMORY_DATABASE_NAME)

  if (existing) {
    upsertDatabase({
      ...existing,
      file: MEMORY_DATABASE_FILE,
      tables,
      schema: existing.schema ?? MEMORY_SCHEMA,
      updatedAt: existing.updatedAt,
    })
  } else {
    upsertDatabase({
      name: MEMORY_DATABASE_NAME,
      file: MEMORY_DATABASE_FILE,
      purpose: MEMORY_PURPOSE,
      usage: MEMORY_USAGE,
      schema: MEMORY_SCHEMA,
      tables,
      createdAt: nowString,
      updatedAt: nowString,
    })
  }

  writeAstralMd()
  return { path, created: !existed }
}

export interface AddMemoryInput {
  content: string
  key?: string
  category?: string
  tags?: string
  importance?: number
}

export interface MemoryRow {
  id: number | bigint
  key: string | null
  content: string
  category: string
  tags: string
  importance: number
  created_at: string
  updated_at: string
}

export async function addMemory(input: AddMemoryInput): Promise<{ ok: true; action: "created" | "updated"; memory: MemoryRow }> {
  await ensureMemoryDatabase()

  const content = String(input.content ?? "").trim()
  if (!content) {
    throw new Error("content 不能为空")
  }

  let key: string | null = null
  if (input.key !== undefined) {
    key = String(input.key).trim()
    if (!key) {
      throw new Error("key 不能为空字符串")
    }
  }

  const category = String(input.category ?? "general").trim() || "general"
  const tags = String(input.tags ?? "").trim()
  const importance = normalizeImportance(input.importance)
  const nowString = new Date().toISOString()

  const db = await openDatabase(join(astralRoot(), MEMORY_DATABASE_FILE))
  try {
    let action: "created" | "updated" = "created"
    let id: number | bigint | undefined

    if (key) {
      const existing = db.prepare("SELECT id FROM memories WHERE key = ?").get(key) as { id: number | bigint } | undefined
      if (existing) {
        db.prepare(
          "UPDATE memories SET content = ?, category = ?, tags = ?, importance = ?, updated_at = ? WHERE key = ?",
        ).run(content, category, tags, importance, nowString, key)
        action = "updated"
        id = existing.id
      } else {
        const result = db.prepare(
          "INSERT INTO memories (key, content, category, tags, importance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        ).run(key, content, category, tags, importance, nowString, nowString)
        id = result.lastInsertRowid
      }
    } else {
      const result = db.prepare(
        "INSERT INTO memories (content, category, tags, importance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(content, category, tags, importance, nowString, nowString)
      id = result.lastInsertRowid
    }

    if (id === undefined) {
      throw new Error("写入记忆失败：未获取到记录 ID")
    }

    const memory = db.prepare("SELECT * FROM memories WHERE id = ?").get(id)
    if (!memory) {
      throw new Error("写入记忆失败：读回记录不存在")
    }
    return { ok: true, action, memory: memory as MemoryRow }
  } finally {
    db.close()
  }
}

export interface SearchMemoryInput {
  query?: string
  limit?: number
}

export async function searchMemory(input: SearchMemoryInput): Promise<{ ok: true; query: string; count: number; memories: MemoryRow[] }> {
  await ensureMemoryDatabase()
  const query = String(input.query ?? "").trim()
  const limit = normalizeLimit(input.limit, 10, 50)

  const db = await openDatabase(join(astralRoot(), MEMORY_DATABASE_FILE))
  try {
    let memories: MemoryRow[]
    if (query) {
      const like = `%${query}%`
      memories = db.prepare(
        `SELECT id, key, content, category, tags, importance, created_at, updated_at
         FROM memories
         WHERE content LIKE ? OR key LIKE ? OR category LIKE ? OR tags LIKE ?
         ORDER BY importance DESC, updated_at DESC
         LIMIT ?`,
      ).all(like, like, like, like, limit)
    } else {
      memories = db.prepare(
        `SELECT id, key, content, category, tags, importance, created_at, updated_at
         FROM memories
         ORDER BY updated_at DESC
         LIMIT ?`,
      ).all(limit)
    }
    return { ok: true, query, count: memories.length, memories: memories as MemoryRow[] }
  } finally {
    db.close()
  }
}

export interface ListMemoryInput {
  category?: string
  limit?: number
}

export async function listMemory(input: ListMemoryInput): Promise<{ ok: true; count: number; memories: MemoryRow[] }> {
  await ensureMemoryDatabase()
  const limit = normalizeLimit(input.limit, 20, 100)

  const db = await openDatabase(join(astralRoot(), MEMORY_DATABASE_FILE))
  try {
    let memories: MemoryRow[]
    if (input.category) {
      memories = db.prepare(
        `SELECT id, key, content, category, tags, importance, created_at, updated_at
         FROM memories
         WHERE category = ?
         ORDER BY updated_at DESC
         LIMIT ?`,
      ).all(input.category, limit)
    } else {
      memories = db.prepare(
        `SELECT id, key, content, category, tags, importance, created_at, updated_at
         FROM memories
         ORDER BY updated_at DESC
         LIMIT ?`,
      ).all(limit)
    }
    return { ok: true, count: memories.length, memories: memories as MemoryRow[] }
  } finally {
    db.close()
  }
}

export interface UpdateMemoryInput {
  id: number | string
  content?: string
  key?: string
  category?: string
  tags?: string
  importance?: number
}

export async function updateMemory(input: UpdateMemoryInput): Promise<{ ok: true; memory: MemoryRow }> {
  await ensureMemoryDatabase()
  const id = parseMemoryId(input.id)

  const db = await openDatabase(join(astralRoot(), MEMORY_DATABASE_FILE))
  try {
    const existing = db.prepare("SELECT * FROM memories WHERE id = ?").get(id) as MemoryRow | undefined
    if (!existing) {
      throw new Error(`不存在 ID 为 ${id} 的记忆`)
    }

    const fields: string[] = []
    const values: unknown[] = []

    if (input.content !== undefined) {
      const content = String(input.content).trim()
      if (!content) throw new Error("content 不能为空")
      fields.push("content = ?")
      values.push(content)
    }
    if (input.key !== undefined) {
      let key = String(input.key).trim()
      if (!key) throw new Error("key 不能为空字符串")
      const conflict = db.prepare("SELECT id FROM memories WHERE key = ? AND id != ?").get(key, id)
      if (conflict) throw new Error(`key 已存在：${key}`)
      fields.push("key = ?")
      values.push(key)
    }
    if (input.category !== undefined) {
      let category = String(input.category).trim()
      if (!category) throw new Error("category 不能为空")
      fields.push("category = ?")
      values.push(category)
    }
    if (input.tags !== undefined) {
      fields.push("tags = ?")
      values.push(String(input.tags).trim())
    }
    if (input.importance !== undefined) {
      fields.push("importance = ?")
      values.push(normalizeImportance(input.importance))
    }

    if (fields.length === 0) {
      throw new Error("未提供任何要更新的字段")
    }

    fields.push("updated_at = ?")
    values.push(new Date().toISOString(), id)

    db.prepare(`UPDATE memories SET ${fields.join(", ")} WHERE id = ?`).run(...values)

    const memory = db.prepare("SELECT * FROM memories WHERE id = ?").get(id)
    if (!memory) throw new Error("更新后读取记忆失败")
    return { ok: true, memory: memory as MemoryRow }
  } finally {
    db.close()
  }
}

export interface RemoveMemoryInput {
  id: number | string
}

export async function removeMemory(input: RemoveMemoryInput): Promise<{ ok: true; removedId: number }> {
  await ensureMemoryDatabase()
  const id = parseMemoryId(input.id)

  const db = await openDatabase(join(astralRoot(), MEMORY_DATABASE_FILE))
  try {
    const existing = db.prepare("SELECT id FROM memories WHERE id = ?").get(id)
    if (!existing) {
      throw new Error(`不存在 ID 为 ${id} 的记忆`)
    }

    const result = db.prepare("DELETE FROM memories WHERE id = ?").run(id)
    if ((result.changes as number) === 0) {
      throw new Error(`删除 ID 为 ${id} 的记忆失败`)
    }
    return { ok: true, removedId: id }
  } finally {
    db.close()
  }
}

function normalizeImportance(value: unknown): number {
  const n = Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > 5) {
    throw new Error("importance 必须是 1 到 5 之间的整数")
  }
  return n
}

function normalizeLimit(value: unknown, defaultValue: number, maxValue: number): number {
  const limit = value === undefined ? defaultValue : Number(value)
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit < 1) {
    throw new Error(`limit 必须是 1 到 ${maxValue} 之间的整数`)
  }
  return Math.min(limit, maxValue)
}

function parseMemoryId(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new Error("id 必须是正整数")
  }
  return n
}
