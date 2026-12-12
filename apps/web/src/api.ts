export type Topic = {
  id: number
  title: string
  section: string
  description: string
  body: string
  cards: { id: number; front: string; back: string }[]
  quizCount: number
  testCount: number
}
export type Mode = 'quiz' | 'test' | 'exam'
export type Question = {
  id: number
  kind: 'single' | 'multiple' | 'matching' | 'context'
  text: string
  context: string
  options: { id: string; text: string }[]
  pairs?: string[]
}
export type Play = {
  id: number
  mode: Mode
  topicId: number | null
  title: string
  deadline: string | null
  questions: Question[]
  answers: Record<string, string[]>
  feedback?: Record<string, { correct: string[]; explanation: string }>
}
export type Result = {
  id: number
  mode: Mode
  topicId: number | null
  title: string
  finishedAt: string
  score: number
  maxScore: number
  seconds: number
  items: (Question & {
    answer: string[]
    correct: string[]
    explanation: string
    score: number
    maxScore: number
  })[]
}
export type Track = 'infomat' | 'law_history' | 'chem_bio' | 'geo_bio'
export type State = {
  user: null | { id: number; email: string; name: string; staff: boolean; beta: boolean; track: Track }
  topics: Topic[]
  history: Result[]
  due: number[]
  reviewed: number[]
  read: number[]
  saved: number[]
  active: Play | null
  level: string | null
  examReady: boolean
}
export const blank: State = {
  user: null,
  topics: [],
  history: [],
  due: [],
  reviewed: [],
  read: [],
  saved: [],
  active: null,
  level: null,
  examReady: false,
}
export type PageProps = {
  state: State
  update: (s: State) => void
  refresh: () => Promise<void>
  login: () => void
  toast: (s: string) => void
}
export function scopedState(data: State): State {
  if (data.user?.track === 'infomat') return data
  return { ...blank, user: data.user }
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const csrf =
    document.cookie
      .split('; ')
      .find((v) => v.startsWith('csrftoken='))
      ?.split('=')[1] ?? ''
  const data = await fetch('/api/v1/' + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-CSRFToken': csrf } : {},
    credentials: 'same-origin',
    cache: 'no-store',
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(16000),
  }).catch(() => {
    throw Error('offline')
  })
  const response = await data.json().catch(() => null)
  if (!data.ok || !response) throw Error(response?.error || (data.status === 403 ? 'forbidden' : 'server'))
  return response
}
export const getState = () => request<State>('state/')
export const post = <T>(path: string, body: unknown) => request<T>(path, body)
