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