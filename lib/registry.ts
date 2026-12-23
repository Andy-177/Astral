import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { astralRoot } from "./paths.ts"

export interface TableColumn {
  name: string
  type: string
  notNull: boolean
  primaryKey: boolean
}

export interface TableInfo {
  name: string
  type: "table" | "view"
  columns: TableColumn[]
}

export interface DatabaseRecord {
  name: string
  file: string
  purpose: string
  usage: string
  schema?: string
  tables: TableInfo[]
  createdAt: string
  updatedAt: string
}

interface Registry {
  version: 1
  databases: DatabaseRecord[]
}

function registryPath(): string {
  return join(astralRoot(), "databases.json")
}

function astralMdPath(): string {
  return join(astralRoot(), "AstralDB.md")
}

function emptyRegistry(): Registry {
  return { version: 1, databases: [] }
}

export function ensureRegistry(): Registry {
  mkdirSync(astralRoot(), { recursive: true })
  const path = registryPath()
  if (!existsSync(path)) {
    writeAtomically(path, JSON.stringify(emptyRegistry(), null, 2) + "\n")
    return emptyRegistry()
  }
  const raw = readFileSync(path, "utf8")
  try {
    const parsed = JSON.parse(raw) as Registry
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.databases)) {
      throw new Error("databases.json 的格式不正确")
    }
    return parsed
  } catch (error) {
    throw new Error(`读取 ${path} 失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

function existsSyncFile(path: string): boolean {
  try {
    readFileSync(path)
    return true
  } catch {
    return false
  }
}

export function writeRegistry(registry: Registry): void {
  writeAtomically(registryPath(), JSON.stringify(registry, null, 2) + "\n")
}

export function upsertDatabase(record: DatabaseRecord): DatabaseRecord {
  const registry = ensureRegistry()
  const index = registry.databases.findIndex((item) => item.name.toLowerCase() === record.name.toLowerCase())
  if (index >= 0) registry.databases[index] = record
  else registry.databases.push(record)

  registry.databases.sort((a, b) => {
    if (a.name === "Memory") return -1
    if (b.name === "Memory") return 1
    return a.name.localeCompare(b.name)
  })

  writeRegistry(registry)
  return record
}

export function getDatabaseRecord(name: string): DatabaseRecord | undefined {
  const registry = ensureRegistry()
  const normalized = name.trim().toLowerCase().replace(/\.db$/, "")
  return registry.databases.find((item) => item.name.toLowerCase().replace(/\.db$/, "") === normalized)
}

export function allDatabaseRecords(): DatabaseRecord[] {
  return ensureRegistry().databases
}

export function writeAstralMd(): void {
  const registry = ensureRegistry()
  const root = astralRoot()
  const lines: string[] = [
    "# Astral 数据库",
    "",
    `Astral 的专用数据目录：\`${root}\``,
    "",
    "此文件由 Astral 插件自动生成并维护，记录每个 SQLite 数据库的用途、表结构和使用方法。机器可读元数据保存在 `databases.json`。",
    "新增、更新或删除数据库时，请使用 `astral_database` 工具，让插件同步更新本文件；不要只手工修改本文件。",
    "",
    "## 快速使用",
    "",
    "- `astral_status`：检查目录、Memory.db、note.md、AstralDB.md 和数据库列表。",
    "- `astral_memory`：增删改查长期记忆（Memory.db）。",
    "- `astral_note`：追加、查看、完成或删除临时备忘（note.md）。",
    "- `astral_database`：创建/注册数据库、查看结构、只读查询、写入/变更。",
    "",
    "---",
    "",
  ]

  if (registry.databases.length === 0) {
    lines.push("暂无已登记的数据库。", "")
  }

  for (const db of registry.databases) {
    lines.push(
      `## ${db.name}`,
      "",
      `- 文件：\`${db.file}\``,
      `- 用途：${db.purpose}`,
      `- 使用方法：${db.usage}`,
      `- 结构：${describeTables(db.tables)}`,
      `- 创建时间：${db.createdAt}`,
      `- 更新时间：${db.updatedAt}`,
    )

    if (db.schema) {
      lines.push("- 建表/变更语句：", "", "```sql", db.schema.trim(), "```", "")
    } else {
      lines.push("- 建表/变更语句：未记录（可能由其他工具创建，结构以数据库实际内容为准）。", "")
    }

    lines.push("---", "")
  }

  lines.push(
    "> 提示：Memory.db 是默认的长期记忆库；note.md 是临时备忘，不是 SQLite 数据库。",
    "> 敏感信息（密码、密钥、令牌）不要原文存入这些数据库。",
    "",
  )

  writeAtomically(astralMdPath(), lines.join("\n"))
}

function describeTables(tables: TableInfo[]): string {
  if (tables.length === 0) return "暂无表或视图"
  return tables
    .map((table) => {
      const columns = table.columns.map((column) => column.name).join(", ")
      return `\`${table.name}\`（${table.type}：${columns}）`
    })
    .join("；")
}

function writeAtomically(path: string, content: string): void {
  const temp = `${path}.tmp-${process.pid}-${Date.now()}`
  writeFileSync(temp, content, "utf8")
  renameSync(temp, path)
}