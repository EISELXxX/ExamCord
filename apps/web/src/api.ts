import { bind, capture, currentCourse, cookieValue, pendingLogout, tag } from './session'
export type ReferenceEntry = {
  language: 'Python' | 'SQL' | 'HTML' | 'CSS' | 'JavaScript' | 'PHP' | 'Excel' | 'Формулы'
  english?: string
  dataset?: string
  group: string
  name: string
  syntax: string
  meaning: string
  example: string
  result: string
  tip?: string
}
export type Topic = {
  id: number
  code: string
  subject: string
  title: string
  section: string
  description: string
  body: string
  imageCredits?: {
    image: string
    author: string
    license: string
    source_url?: string
    license_url?: string
    changes?: string
    width?: number
    height?: number
    kind?: 'map' | 'drawing' | 'photo'
    cover?: boolean
  }[]
  exercises?: { title: string; chapter: string; prompt: string; solution: string }[]
  references?: ReferenceEntry[]
  books?: { title: string; chapter: string; first: number; last: number; href: string }[]
  cards: { id: number; front: string; back: string; revision?: number }[]
  forms?: {quiz:number[];test:number[]}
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
  purpose?: string
  form?: number
  topicId: number | null
  title: string
  deadline: string | null
  questions: Question[]
  answers: Record<string, string[]>
  feedback?: Record<string, { correct: string[]; explanation: string }>
}
export type Result = {
  sameForm?:boolean
  id: number
  subject: string
  mode: Mode
  purpose?: string
  form?: number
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
export type SubjectChoice = {
  total?: number
  done?: number
  code: string
  title: string
  group: 'profile' | 'common' | 'other'
  status: 'open' | 'closed' | 'soon'
}
type Profile = {
  intake?: import('./Journey').Intake | {skipped?:boolean}
  placement?: import('./Journey').Placement
  growth?: import('./Awards').Growth
  planner?: import('./planner').PlannerData | null
  subjects?: SubjectChoice[]
  selectedSubject?: string | null
  session?: string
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
  historyDateForms?: number[]
  evidence?: {topic:number;n:number;percent:number;error:number|null}[]
  dailyLimit?: number
  introduced?: number
  repeatCount?: number
  newAvailable?: number
  miniReady?: boolean
  skills?: { id: number; topicId: number; title: string; n: number; percent: number | null }[]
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
export function selectedSpace(state: State) {
  const user = state.user
  return user?.subjects?.find((s) => s.code === user.selectedSubject)
}
export function selectedTitle(state: State) {
  const user = state.user
  return (
    selectedSpace(state)?.title ??
    user?.founderSubjects?.find(({ code }) => code === user.course?.subject)?.title
  )
}
export function maxScore(state: State) {
  const code = selectedSpace(state)?.code ?? state.user?.course?.subject
  return code === 'kazakhstan-history'
    ? 20
    : code === 'math-literacy' || code === 'reading-literacy'
      ? 10
      : 50
}
function eligible(state: State) {
  const u = state.user
  if (!u?.track || !u.course) return false
  const code = u.course.subject
  if (u.subjects && (selectedSpace(state)?.status !== 'open' || u.selectedSubject !== code)) return false
  if (u.founderSubjects) return u.founderSubjects.some((s) => s.code === code)
  const profiles = {
    infomat: ['informatics', 'mathematics'],
    law_history: ['law', 'world-history'],
    geo_bio: ['geography', 'biology'],
    chem_bio: ['chemistry', 'biology'],
  }
  return (
    profiles[u.track]?.includes(code) ||
    ['reading-literacy', 'math-literacy', 'kazakhstan-history'].includes(code)
  )
}
export function scopedState(data: State): State {
  const user = data.user
  const course = user?.course
  if (
    eligible(data) &&
    course &&
    (course.expiresAt === null || Date.parse(course.expiresAt) > Date.now()) &&
    data.topics.every((t) => t.subject === course.subject) &&
    data.history.every((a) => a.subject === course.subject) &&
    (!data.active || data.active.subject === course.subject)
  )
    return data
  return { ...blank, user: user ? { ...user, course: null } : null }
}

export class ApiError extends Error {
  constructor(
    code: string,
    readonly status: number,
  ) {
    super(code)
  }
}
export const stale = (e: unknown) => e instanceof Error && e.message === 'stale'

async function request<T>(path: string, body?: unknown, session = tag()): Promise<T> {
  const valid = capture()
  if (!valid()) throw Error('stale')
  const auth = path.startsWith('auth/')
  const writing = body !== undefined
  if (writing && !auth && !session) throw Error('stale')
  let data: Response
  let response
  try {
    data = await fetch('/api/v1/' + path, {
      method: writing ? 'POST' : 'GET',
      headers: writing
        ? {
            'Content-Type': 'application/json',
            'X-CSRFToken': cookieValue('csrftoken'),
            'X-Orbit-Session': session,
          }
        : {},
      credentials: 'same-origin',
      cache: 'no-store',
      body: writing
        ? JSON.stringify(
            !auth && path !== 'subject/' && path !== 'profile/' && body && typeof body === 'object'
              ? { subject: currentCourse(), ...body }
              : body,
          )
        : undefined,
      signal: AbortSignal.timeout(16000),
    })
    response = await data.json().catch(() => null)
  } catch {
    throw new ApiError(valid() ? 'offline' : 'stale', 0)
  }
  if (!valid()) throw Error('stale')
  if (!data.ok || !response) {
    const code =
      data.status === 429
        ? 'rate_limit'
        : data.status >= 500
          ? 'server'
          : response?.error || (data.status === 403 ? 'forbidden' : 'server')
    if (!auth && (data.status === 401 || data.status === 403 || code === 'session_changed')) {
      window.dispatchEvent(new CustomEvent('orbit:access-denied', { detail: code }))
    }
    throw new ApiError(code, data.status)
  }
  if (!auth && writing && response.user && response.user.session !== session) throw Error('stale')
  return response as T
}

let retry: Promise<void> | undefined
export async function flushLogout() {
  const pending = pendingLogout()
  if (!pending) return
  if (retry) return retry
  const valid = capture()
  retry = (async () => {
    try {
      // A missing CSRF cookie can occur after the browser has been restarted.
      if (!cookieValue('csrftoken')) await request<State>('state/')
      if (!valid()) return
      await request<State>('auth/logout/', {}, pending)
    } catch (e) {
      if (!(e instanceof ApiError && e.message === 'session_changed')) throw e
    }
    if (valid()) bind('', 'guest')
  })().finally(() => {
    retry = undefined
  })
  return retry
}

export const getState = () => request<State>('state/')
export const post = <T>(path: string, body: unknown) => request<T>(path, body)
