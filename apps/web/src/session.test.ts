import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { bind, capture, leave, pendingLogout, watchSession, tag } from './session'
import { drain, enqueue, inspect } from './outbox'
import { flushLogout, post } from './api'

const event = { eventId: 'event-1', rating: 3, at: '2026-12-12T12:00:00Z', cardId: 8, subject: 'informatics' }
const ack = { ack: event.eventId, ownerId: 1, subject: event.subject }
function reply(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status })
}
const fetcher = vi.fn()
let storage: Storage
beforeEach(() => {
  const mem: Record<string, string> = {}
  storage = Object.defineProperties(mem, {
    getItem: { value: (k: string) => mem[k] ?? null },
    setItem: {
      value: (k: string, v: string) => {
        mem[k] = v
      },
    },
    removeItem: { value: (k: string) => delete mem[k] },
  }) as unknown as Storage
  vi.stubGlobal('localStorage', storage)
  vi.stubGlobal('window', new EventTarget())
  const jar = new Map([['csrftoken', 'token']])
  vi.stubGlobal(
    'document',
    Object.defineProperty(new EventTarget(), 'cookie', {
      get: () => [...jar].map((pair) => pair.join('=')).join('; '),
      set: (raw: string) => {
        const [name, value] = raw.split(';')[0].split('=')
        jar.set(name, value)
      },
    }),
  )
  vi.stubGlobal('fetch', fetcher)
  vi.stubGlobal('BroadcastChannel', undefined)
  bind('alpha', '1:infomat:informatics')
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetcher.mockReset()
})

it('drops a delayed response and rejects stale side effects after logout and another login', async () => {
  const valid = capture()
  let resolve!: (r: Response) => void
  fetcher.mockImplementation(() => new Promise<Response>((done) => (resolve = done)))
  const task = post('profile/', { name: 'private' })
  leave()
  bind('beta', '2:infomat:informatics')
  resolve(reply({ user: { session: 'alpha' } }))
  await expect(task).rejects.toThrow('stale')
  expect(valid()).toBe(false)
  expect(tag()).toBe('beta')
})
it('prevents the late logout ACK from invalidating a new login', async () => {
  leave()
  let finish!: (r: Response) => void
  fetcher.mockImplementation(() => new Promise<Response>((done) => (finish = done)))
  const task = flushLogout()
  expect(fetcher.mock.calls[0][1].headers['X-Orbit-Session']).toBe('alpha')
  bind('beta', '2:infomat:informatics')
  finish(reply({ user: null }))
  await expect(task).rejects.toThrow('stale')
  expect(tag()).toBe('beta')
  expect(pendingLogout()).toBe('')
})
it('invalidates the other tab even before processing storage events', () => {
  const clear = vi.fn()
  const off = watchSession(clear)
  const valid = capture()
  document.cookie = 'orbit_epoch=out.alpha'
  expect(valid()).toBe(false)
  window.dispatchEvent(new Event('storage'))
  expect(clear).toHaveBeenCalledTimes(1)
  expect(pendingLogout()).toBe('alpha')
  off()
})
it('persists before sending, retries a lost ACK with the same ID and scopes delivery by owner', async () => {
  expect(enqueue(1, event)).toBe(true)
  expect(fetcher).not.toHaveBeenCalled()
  await drain(2, event.subject, () => true)
  await drain(1, 'biology', () => true)
  expect(fetcher).not.toHaveBeenCalled()
  fetcher.mockRejectedValueOnce(Error('network')).mockResolvedValueOnce(reply(ack))
  expect((await drain(1, event.subject, () => true)).reason).toBe('offline')
  expect(inspect(1).rows).toHaveLength(1)
  expect((await drain(1, event.subject, () => true)).sent).toBe(1)
  expect(fetcher.mock.calls[0][1].body).toBe(fetcher.mock.calls[1][1].body)
  expect(inspect(1).rows).toHaveLength(0)
})
it.each([
  [400, 'invalid', 'quarantined', 'invalid'],
  [400, 'invalid_at', 'rejected', 'invalid_at'],
  [410, 'archived', 'rejected', 'archived'],
  [404, 'empty', 'quarantined', 'invalid'],
  [409, 'conflict', 'quarantined', 'conflict'],
  [429, 'forbidden', 'pending', 'rate_limit'],
  [500, 'error', 'pending', 'server'],
  [401, 'auth', 'pending', 'auth'],
  [403, 'auth', 'pending', 'forbidden'],
])('retains %s %s with the correct disposition', async (status, code, state, reason) => {
  enqueue(1, event)
  fetcher.mockResolvedValue(reply({ error: code }, Number(status)))
  expect((await drain(1, event.subject, () => true)).reason).toBe(reason)
  expect(inspect(1).rows[0].status).toBe(state)
})
it('does not delete on ambiguous or wrong-owner ACK', async () => {
  enqueue(1, event)
  fetcher.mockResolvedValue(reply({ ...ack, ownerId: 2 }))
  expect((await drain(1, event.subject, () => true)).sent).toBe(0)
  expect(inspect(1).rows[0].status).toBe('quarantined')
})
it('ignores malformed records without blocking a legacy entry', () => {
  storage.setItem('ent.review.v1.1.bad', '{')
  storage.setItem('ent.review.v1.1.event-1', JSON.stringify({ ...event, subject: undefined }))
  expect(inspect(1).damaged).toBe(1)
  expect(inspect(1).rows[0].subject).toBe('informatics')
})
it('never sends on quota failure or disabled storage', () => {
  vi.stubGlobal('localStorage', {
    setItem() {
      throw Error('quota')
    },
  })
  expect(enqueue(1, event)).toBe(false)
  vi.stubGlobal('localStorage', undefined)
  expect(inspect(1).blocked).toBe(true)
  expect(enqueue(1, event)).toBe(false)
  expect(fetcher).not.toHaveBeenCalled()
})

it('never attempts another owner or subject even if a stale caller supplies their queue key', async () => {
  enqueue(2, event)
  enqueue(1, { ...event, subject: 'biology' })
  await drain(2, 'informatics', () => true)
  await drain(1, 'biology', () => true)
  expect(fetcher).not.toHaveBeenCalled()
  expect(inspect(2).rows).toHaveLength(1)
  expect(inspect(1).rows).toHaveLength(1)
})
