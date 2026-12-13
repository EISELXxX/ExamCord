import { describe, it, expect } from 'vitest'
import { dateKey, week, targetDays, activity, remaining, matchTopic } from './logic'
import { blank, scopedState, type Topic } from './api'
import { t } from './ru'
describe('track isolation', () => {
  it('discards old informatics snapshots outside the active course', () => {
    const stale = {
      ...blank,
      topics: [{ id: 1 } as Topic],
      active: {} as never,
      saved: [1],
      history: [{} as never],
      level: 'C2',
      examReady: true,
    }
    expect(scopedState(stale)).toEqual(blank)
    for (const track of ['law_history', 'chem_bio', 'geo_bio', 'infomat'] as const) {
      const user = { id: 1, name: 'Test', email: '', beta: true, staff: false, track, course: null }
      expect(scopedState({ ...stale, user })).toEqual({ ...blank, user })
      expect(t.tracks[track].full).toContain(t.tracks[track].second)
      expect(t.tracks[track].full.includes(t.subject)).toBe(track === 'infomat')
    }
  })
  it('requires a current subject grant even with an assigned pair', () => {
    const course = { subject: 'informatics', expiresAt: null } as const
    const user = {
      id: 1,
      name: 'Test',
      email: '',
      beta: true,
      staff: false,
      track: 'infomat',
      course,
    } as const
    const current = { ...blank, user, topics: [{ id: 1, subject: 'informatics' } as Topic] }
    expect(scopedState(current)).toEqual(current)
    for (const expiresAt of ['2000-01-01T00:00:00Z', 'invalid']) {
      const closed = scopedState({ ...current, user: { ...user, course: { ...course, expiresAt } } })
      expect(closed.topics).toEqual([])
      expect(closed.user?.course).toBeNull()
    }
    expect(scopedState({ ...current, user: { ...user, track: 'geo_bio' } }).topics).toEqual([])
    expect(scopedState({ ...current, user: { ...user, track: null } }).topics).toEqual([])
    expect(scopedState({ ...current, topics: [{ id: 2, subject: 'biology' } as Topic] }).topics).toEqual([])
  })
})
describe('empty account', () => {
  it('returns no invented activity or grades', () => {
    expect(activity(blank, [])).toEqual([])
    expect(remaining(blank)).toBe(null)
  })
  it('uses local days, crossing months and Sunday correctly', () => {
    expect(week(new Date(2027, 0, 3)).map(dateKey)).toEqual([
      '2026-12-28',
      '2026-12-29',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2027-01-02',
      '2027-01-03',
    ])
    expect(targetDays('2027-01-01', new Date(2026, 11, 31, 23))).toEqual(1)
    expect(targetDays('2026-12-03', new Date(2026, 11, 31, 23))).toEqual(0)
  })
  it('counts active days once, across sources', () => {
    expect(
      activity({ ...blank, history: [{ finishedAt: '2026-12-12T12:00:00Z' } as never] }, ['2026-12-12']),
    ).toEqual(['2026-12-12'])
  })
  it('matches metadata and no unlisted lessons', () => {
    const a = { id: 1, section: 'a', title: 'тЕст', description: '' } as Topic
    expect(matchTopic(a, ' ТЕСт ')).toBe(true)
    const chapter = { chapter: 'Таблица истинности', title: 'Пример', prompt: 'Задача', solution: 'Ответ' }
    const b = { ...a, exercises: [chapter, chapter] }
    expect(matchTopic(b, 'ИСТИННОСТИ')).toBe(true)
    expect(matchTopic(b, 'Ответ')).toBe(false)
    expect(remaining({ ...blank, topics: [a], read: [1] })).toBe(null)
  })
})
