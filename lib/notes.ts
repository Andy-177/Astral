import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomBytes } from "node:crypto"
import { homedir } from "node:os"

export const NOTE_FILE = "note.md"

export const DEFAULT_NOTE_CONTENT = `# Astral 临时备忘

这里记录暂待办、想法和事务。完成后请用 astral_note 的 done 标记，或用 remove 删除；需要长期保留的内容请写入 Memory.db 或专门数据库。

> 建议使用 astral_note 工具追加、完成或删除备忘；保留此标题，方便插件识别。
`

function astralRoot(): string {
  const override = process.env.ASTRAL_HOME?.trim()
  return override ? resolve(override) : resolve(homedir(), ".Astral")
}

export function notePath(): string {
  return join(astralRoot(), NOTE_FILE)
}

export function ensureNotes(): void {
  mkdirSync(astralRoot(), { recursive: true })
  const path = notePath()
  if (!existsSync(path)) {
    writeFileSync(path, DEFAULT_NOTE_CONTENT, "utf8")
  }
}

export interface NoteItem {
  id: string
  done: boolean
  text: string
  createdAt: string
}

interface ParsedNote {
  note: NoteItem
  lineIndex: number
  indent: string
}

function newNoteId(): string {
  return `n_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`
}

function localTimestamp(): string {
  return new Date().toLocaleString("sv-SE")
}

function parseNotes(content: string): { notes: NoteItem[]; parsed: ParsedNote[]; lines: string[] } {
  const notes: NoteItem[] = []
  const parsed: ParsedNote[] = []
  const lines = content.split(/\r?\n/)

  lines.forEach((line, index) => {
    const match = line.match(/^(\s*)- \[([ xX])\]\s+(.*)$/)
    if (!match) return

    const body = match[3].trim()
    const parts = body.split(" | ")
    if (parts.length < 3) return

    const id = parts[0].trim()
    const createdAt = parts[1].trim()
    const text = parts.slice(2).join(" | ").trim()
    if (!id || !createdAt || !text) return

    notes.push({ id, done: match[2].toLowerCase() === "x", text, createdAt })
    parsed.push({ note: notes[notes.length - 1], lineIndex: index, indent: match[1] })
  })

  return { notes, parsed, lines }
}

export async function addNote(text: string): Promise<{ ok: true; note: NoteItem }> {
  ensureNotes()
  const trimmed = String(text).trim()
  if (!trimmed) {
    throw new Error("备忘内容不能为空")
  }

  const path = notePath()
  const previous = existsSync(path) ? readFileSync(path, "utf8") : ""
  const prefix = previous.length > 0 && !previous.endsWith("\n") ? "\n" : ""

  const id = newNoteId()
  const createdAt = localTimestamp()
  const line = `- [ ] ${id} | ${createdAt} | ${trimmed}\n`

  writeFileSync(path, previous + prefix + line, "utf8")
  return { ok: true, note: { id, done: false, text: trimmed, createdAt } }
}

export async function listNotes(): Promise<{ ok: true; count: number; notes: NoteItem[] }> {
  ensureNotes()
  const path = notePath()
  const content = existsSync(path) ? readFileSync(path, "utf8") : ""
  const { notes } = parseNotes(content)
  return { ok: true, count: notes.length, notes }
}

export async function doneNote(id: string): Promise<{ ok: true; note: NoteItem }> {
  ensureNotes()
  const path = notePath()
  const content = existsSync(path) ? readFileSync(path, "utf8") : ""
  const { parsed, lines } = parseNotes(content)

  const entry = parsed.find((item) => item.note.id === id)
  if (!entry) {
    throw new Error(`找不到 ID 为 ${id} 的备忘`)
  }
  if (entry.note.done) {
    return { ok: true, note: entry.note }
  }

  lines[entry.lineIndex] = `${entry.indent}- [x] ${id} | ${entry.note.createdAt} | ${entry.note.text}`
  writeFileSync(path, lines.join("\n"), "utf8")

  return { ok: true, note: { ...entry.note, done: true } }
}

export async function removeNote(id: string): Promise<{ ok: true; removedId: string }> {
  ensureNotes()
  const path = notePath()
  const content = existsSync(path) ? readFileSync(path, "utf8") : ""
  const { notes, parsed, lines } = parseNotes(content)

  const entry = parsed.find((item) => item.note.id === id)
  if (!entry) {
    throw new Error(`找不到 ID 为 ${id} 的备忘`)
  }

  const remaining = linesWithoutId(lines, parsed.map((item) => item.lineIndex), id)
  writeFileSync(path, remaining.join("\n"), "utf8")
  return { ok: true, removedId: id }
}

function linesWithoutId(allLines: string[], matchedLineIndexes: number[], removedId: string): string[] {
  const matchedSet = new Set(matchedLineIndexes)
  return allLines.filter((_line, index) => !matchedSet.has(index))
}
