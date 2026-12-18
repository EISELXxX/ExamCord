import type { State, Topic } from './api'
import { diagramText } from './StudyFigure'
export function dateKey(d: Date) {
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function moveDay(d: Date, n: number) {
  const v = new Date(d)
  v.setDate(d.getDate() + n)
  return v
}
export function week(day: Date) {
  const offset = (day.getDay() + 6) % 7
  return Array.from({ length: 7 }, (_, i) => moveDay(day, i - offset))
}
export function targetDays(d: string, today = new Date()) {
  return Math.max(0, Math.round((Date.parse(d) - Date.parse(dateKey(today))) / 86400000))
}
export function activity(state: State, local: string[]) {
  return [...new Set([...local, ...state.history.map((r) => dateKey(new Date(r.finishedAt)))])].sort()
}
export function remaining(state: State) {
  return state.topics.find((t) => !state.read.includes(t.id)) ?? null
}
export function lessonChapters(topic: Topic) {
  if (topic.subject === 'kazakhstan-history')
    return Array.from(topic.body.matchAll(/^## (.+)$/gm), match => match[1].trim())
  // The API attaches the actual section heading to each exercise and reading.
  // Searching the raw Markdown would also match diagram coordinates and code.
  const rows = [...(topic.exercises ?? []), ...(topic.books ?? [])]
  return [...new Set(rows.map(row => row.chapter).filter(Boolean))]
}
export function historyNotesOnly(topics: Topic[]) {
  return topics.length > 0 && topics.every(t =>
    t.subject === 'kazakhstan-history' && !t.quizCount && !t.testCount && !t.cards.length && !t.exercises?.length,
  )
}

function searchable(text: string) {
  return text.toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[‑–—]/g, '-')
}

// Only the public lesson text is searchable. Keep URLs, digests and Markdown control words out.
export function lessonExcerpt(topic: Topic, q: string) {
  if (!q.trim() || !topic.body || !['kazakhstan-history', 'informatics'].includes(topic.subject)) return null
  const body = topic.subject === 'informatics'
    ? diagramText(topic.body).replace(/^```history[\s\S]*?^```[ \t]*$/gm, '')
      .replace(/^```[a-z]*|`/gm, '')
    : topic.body
  const plain = body
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^`{3}history\s*\n(?:time|cards|flow)\||^`{3}|^#{2,3} |^> |^\|[-:| ]+\|$/gm, '')
    .replace(/\*\*/g, '').replace(/[\s|]+/g, ' ').trim()
  const needle = searchable(q.trim())
  const pos = searchable(plain).indexOf(needle)
  if (pos < 0) return null
  const start = pos <= 46 ? 0 : plain.indexOf(' ', pos - 46) + 1
  const end = plain.indexOf(' ', pos + needle.length + 58)
  return {
    before: (start ? '…' : '') + plain.slice(Math.min(pos, start), pos),
    match: plain.slice(pos, pos + needle.length),
    after: plain.slice(pos + needle.length, end < 0 ? undefined : end) + (end < 0 ? '' : '…'),
  }
}

export function matchTopic(topic: Topic, q: string) {
  if (!q.trim()) return true
  const labels = [topic.title, topic.description, topic.section, ...lessonChapters(topic)].join(' ')
  return searchable(labels).includes(searchable(q.trim())) || !!lessonExcerpt(topic, q)
}
export function streak(dates: string[], today = new Date()) {
  let v = dates.includes(dateKey(today)) ? today : moveDay(today, -1),
    n = 0
  while (dates.includes(dateKey(v))) {
    n++
    v = moveDay(v, -1)
  }
  return n
}
export const fmt = (date: Date, o: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'long' }) =>
  date.toLocaleDateString('ru-RU', o)
export function readLocal<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
  }
}
export function storeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}
export function appKey(state: State) {
  const base = 'orbit:' + (state.user?.id ?? 'guest') + ':'
  const code = state.user?.selectedSubject ?? state.user?.course?.subject
  // Preserve existing founder keys and the original student informatics key.
  if (!state.user || (!state.user.founderSubjects && code === 'informatics')) return base
  return base + (code || 'unassigned') + ':'
}
export type Goal = { score: number; date: string }
