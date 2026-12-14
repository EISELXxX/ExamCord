import { ApiError, post, stale } from './api'
import { capture, canDeliver } from './session'

export type ReviewEvent = { revision?:number; eventId: string; cardId: number; rating: number; at: string; subject: string }
type Ack = { ack: string; ownerId: number; subject: string }
type RecordStatus = 'pending' | 'rejected' | 'quarantined'
type Entry = ReviewEvent & { ownerId: number; status: RecordStatus; reason?: string }
const prefix = (owner: number) => 'ent.review.v1.' + owner + '.'
const key = (row: Entry) => prefix(row.ownerId) + row.eventId

export function inspect(owner: number) {
  const rows: Entry[] = []
  let damaged = 0
  try {
    for (const name of Object.keys(localStorage)) {
      if (!name.startsWith(prefix(owner))) continue
      const raw = localStorage.getItem(name)
      if (raw === null) continue
      try {
        const x = JSON.parse(raw)
        // v1 entries had no owner field. The key was already scoped to one account.
        const row: Entry = { ownerId: owner, subject: 'informatics', status: 'pending', ...x }
        if (
          row.ownerId !== owner ||
          typeof row.eventId !== 'string' ||
          !row.eventId ||
          key(row) !== name ||
          typeof row.subject !== 'string' ||
          typeof row.at !== 'string' ||
          !Number.isSafeInteger(row.cardId) ||
          ![1, 2, 3, 4].includes(row.rating) ||
          !['pending', 'rejected', 'quarantined'].includes(row.status)
        ) {
          damaged++
          continue
        }
        rows.push(row)
      } catch {
        damaged++
      }
    }
  } catch {
    return { rows: [], damaged, blocked: true }
  }
  return {
    rows: rows.sort((a, b) => a.at.localeCompare(b.at) || a.eventId.localeCompare(b.eventId)),
    damaged,
    blocked: false,
  }
}

export function enqueue(owner: number, event: ReviewEvent) {
  const row: Entry = { ...event, ownerId: owner, status: 'pending' }
  try {
    const raw = JSON.stringify(row)
    localStorage.setItem(key(row), raw)
    return localStorage.getItem(key(row)) === raw
  } catch {
    return false
  }
}

function failure(error: unknown): [RecordStatus, string] {
  if (!(error instanceof ApiError)) return ['pending', 'server']
  const { status, message } = error
  if (status === 0) return ['pending', 'offline']
  if (status === 401) return ['pending', 'auth']
  if (status === 403) return ['pending', 'forbidden']
  if (status === 429) return ['pending', 'rate_limit']
  if (status >= 500) return ['pending', 'server']
  if (message === 'session_changed') return ['pending', 'auth']
  if (status === 409) return ['quarantined', 'conflict']
  if (status === 410 && message === 'archived') return ['rejected', 'archived']
  if (status === 400 && message === 'invalid_at') return ['rejected', 'invalid_at']
  return ['quarantined', 'invalid']
}

// Every retry uses the same eventId. Parallel tabs may receive the same ACK.
export async function drain(owner: number, subject: string, alive: () => boolean) {
  const valid = capture()
  let sent = 0
  let reason = ''
  const active = () => alive() && valid() && canDeliver(owner, subject)
  for (const row of inspect(owner).rows) {
    if (!active()) break
    if (row.subject !== subject || row.status !== 'pending') continue
    const { eventId, cardId, at, rating } = row
    let outcome: [RecordStatus, string] | undefined
    try {
      const result = await post<Ack>('review/', {
        eventId,
        cardId,
        revision:row.revision,
        at,
        rating,
        subject,
        ownerId: owner,
        ackOnly: true,
      })
      if (result.ack !== eventId || result.ownerId !== owner || result.subject !== subject)
        outcome = ['quarantined', 'invalid']
    } catch (e) {
      if (stale(e)) break
      outcome = failure(e)
    }
    if (!active()) break
    try {
      const name = key(row)
      if (!outcome) {
        localStorage.removeItem(name)
        sent++
      } else {
        const [status, code] = outcome
        reason = code
        if (status === 'pending') break
        if (localStorage.getItem(name) !== null)
          localStorage.setItem(name, JSON.stringify({ ...row, status, reason }))
      }
    } catch {
      reason = 'storage'
      break
    }
  }
  return { sent, reason }
}
