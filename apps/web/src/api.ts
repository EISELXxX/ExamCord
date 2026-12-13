export type Topic = {
  id: number
  code: string
  subject: string
  title: string
  section: string
  description: string
  body: string
  exercises?: { title: string; chapter: string; prompt: string; solution: string }[]
  books?: { title: string; chapter: string; first: number; last: number; href: string }[]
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
  subject: string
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
  subject: string
  mode: Mode
  topicId: number | null
  title: string
  finishedAt: string
  originalScore?: number
  score: number
  maxScore: number
  seconds: number
  items: (Question & {
    answer: string[]
    correct: string[]
    explanation: string
    originalScore?: number
    score: number
    maxScore: number
  })[]
}
export type Track = 'infomat' | 'law_history' | 'chem_bio' | 'geo_bio'
type Profile = {
  id: number
  email: string
  name: string
  staff: boolean
  beta: boolean
  track: Track | null
  founderSubjects?: { code: string; title: string }[]
  course: { subject: string; expiresAt: string | null } | null
}
export type State = {
  user: Profile | null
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
export function selectedTitle(state: State) {
  const user = state.user
  return user?.founderSubjects?.find(({ code }) => code === user.course?.subject)?.title
}
export function scopedState(data: State): State {
  const user = data.user
  const course = user?.course
  if (
    user?.track === 'infomat' &&
    course &&
    (user.founderSubjects ? !!selectedTitle(data) : course.subject === 'informatics') &&
    (course.expiresAt === null || Date.parse(course.expiresAt) > Date.now()) &&
    data.topics.every((t) => t.subject === course.subject) &&
    data.history.every((a) => a.subject === course.subject) &&
    (!data.active || data.active.subject === course.subject)
  )
    return data
  return { ...blank, user: user ? { ...user, course: null } : null }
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
  if ((data.status === 401 || data.status === 403) && !path.startsWith('auth/')) {
    window.dispatchEvent(new Event('orbit:access-denied'))
  }
  if (!data.ok || !response) throw Error(response?.error || (data.status === 403 ? 'forbidden' : 'server'))
  return response
}
export const getState = () => request<State>('state/')
export const post = <T>(path: string, body: unknown) => request<T>(path, body)
