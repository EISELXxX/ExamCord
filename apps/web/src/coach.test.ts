import { expect, it } from 'vitest'
import { forecast, steps } from './coach'
import { blank, type Topic } from './api'
const base = { code: 'x', title: 'X', max: 50, min: 5 }
it('waits for three full exams and weights recent scores more', () => {
  expect(forecast({ ...base, samples: [45, 40] })).toBeNull()
  expect(forecast({ ...base, samples: [45, 40, 30] })).toEqual({ center: 41, low: 30, high: 45, count: 3 })
  expect(forecast({ ...base, samples: [0, 0, 0] })?.center).toBe(0)
})
it('limits the plan to visible topics and skips sparse or strong evidence', () => {
  const topic = { id: 1, title: 'Тема' } as Topic
  const evidence = [
    { topic: 2, n: 8, percent: 20, error: 12 },
    { topic: 1, n: 5, percent: 60, error: 3 },
  ]
  const state = { ...blank, topics: [topic], read: [1], evidence }
  expect(steps(state).map((x) => x.to)).toEqual(['/lesson/1'])
  expect(steps(state)[0].review).toBe(3)
  expect(steps({ ...state, evidence: [{ ...evidence[1], n: 4 }] })).toEqual([])
  expect(steps({ ...state, evidence: [{ ...evidence[1], percent: 80 }] })).toEqual([])
  expect(steps({ ...state, repeatCount: 6 })[0].to).toBe('/cards')
})
