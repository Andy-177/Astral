import { homedir } from "node:os"
import { relative, resolve } from "node:path"

const ALLOWED_DB_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

export function astralRoot(): string {
  const override = process.env.ASTRAL_HOME?.trim()
  return override ? resolve(override) : resolve(homedir(), ".Astral")
}

export function dbFilePath(name: string): string {
  return resolve(astralRoot(), `${name}.db`)
}

export function normalizeDatabaseName(input: string): string {
  let name = input.trim()
  if (name.toLowerCase().endsWith(".db")) {
    name = name.slice(0, -3)
  }
  if (!ALLOWED_DB_NAME.test(name)) {
    throw new Error(
      "数据库名格式不正确：只能包含字母、数字、下划线和连字符，且首字符必须是字母或数字，长度不超过 64 个字符。",
    )
  }
  return name
}

export function resolveDatabasePath(input: string): { name: string; path: string } {
  const name = normalizeDatabaseName(input)
  const path = dbFilePath(name)
  const root = astralRoot()
  const rel = relative(root, path)
  if (rel.startsWith("..") || path !== resolve(root, rel)) {
    throw new Error(`数据库路径必须位于 Astral 目录内：${root}`)
  }
  return { name, path }
}

export function isMemoryDatabase(name: string): boolean {
  return normalizeDatabaseName(name).toLowerCase() === "memory"
}

export const MEMORY_DATABASE_NAME = "Memory"
