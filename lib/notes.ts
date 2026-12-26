import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { randomBytes } from "node:crypto"
import { homedir } from "node:os"

export const NOTE_FILE = "note.json"

export const DEFAULT_NOTE_CONTENT: NoteItem[] = []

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
    writeFileSync(path, JSON.stringify(DEFAULT_NOTE_CONTENT, null, 2) + "\n", "utf8")
  }
}

export interface NoteItem {
  id: string
  done: boolean
  text: string
  createdAt: string
}

function newNoteId(): string {
  return `n_${Date.now().toString(36)}_${randomBytes(3).toString("hex")}`
}

function localTimestamp(): string {
  return new Date().toLocaleString("sv-SE")
}

function readNotes(): NoteItem[] {
  const path = notePath()
  if (!existsSync(path)) return []
  try {
    const content = readFileSync(path, "utf8").trim()
    if (!content) return []
    const parsed = JSON.parse(content) as NoteItem[]
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function writeNotes(notes: NoteItem[]): void {
  writeFileSync(notePath(), JSON.stringify(notes, null, 2) + "\n", "utf8")
}

export async function addNote(text: string): Promise<{ ok: true; note: NoteItem }> {
  ensureNotes()
  const trimmed = String(text).trim()
  if (!trimmed) {
    throw new Error("备忘内容不能为空")
  }

  const id = newNoteId()
  const createdAt = localTimestamp()
  const note: NoteItem = { id, done: false, text: trimmed, createdAt }

  const notes = readNotes()
  notes.push(note)
  writeNotes(notes)

  return { ok: true, note }
}

export async function listNotes(): Promise<{ ok: true; count: number; notes: NoteItem[] }> {
  ensureNotes()
  const notes = readNotes()
  return { ok: true, count: notes.length, notes }
}

export async function doneNote(id: string): Promise<{ ok: true; note: NoteItem }> {
  ensureNotes()
  const notes = readNotes()

  const entry = notes.find((item) => item.id === id)
  if (!entry) {
    throw new Error(`找不到 ID 为 ${id} 的备忘`)
  }
  if (entry.done) {
    return { ok: true, note: entry }
  }

  entry.done = true
  writeNotes(notes)

  return { ok: true, note: { ...entry, done: true } }
}

export async function removeNote(id: string): Promise<{ ok: true; removedId: string }> {
  ensureNotes()
  const notes = readNotes()

  const entry = notes.find((item) => item.id === id)
  if (!entry) {
    throw new Error(`找不到 ID 为 ${id} 的备忘`)
  }

  const remaining = notes.filter((item) => item.id !== id)
  writeNotes(remaining)

  return { ok: true, removedId: id }
}
