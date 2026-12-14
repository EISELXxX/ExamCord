import { expect, it } from 'vitest'
import { splitMinutes, type Intake } from './Journey'
import { steps } from './coach'
import { blank, type State } from './api'

it('keeps the daily budget and gives more time to difficult subjects', () => {
  for (const minutes of [5, 15, 47, 120, 480]) {
    const values = splitMinutes({ ratings: [1, 5, 3, 4, 2], minutes } as Intake)
    expect(values.reduce((a, b) => a + b, 0)).toBe(minutes)
    expect(values[0]).toBeGreaterThan(values[1])
  }
})
it('suggests an accessible diagnostic gap only once', () => {
  const s = {
    ...blank,
    topics: [{ id: 3, title: 'Сети' }],
    user: {
      placement: { result: { rows: [{ topic: 3, correct: 0, total: 2 }] } },
    },
    evidence: [{ topic: 3, n: 10, percent: 20, error: null }],
  } as unknown as State
  expect(steps(s).filter((x) => x.to === '/lesson/3')).toHaveLength(1)
  expect(steps({ ...s, topics: [] })).toHaveLength(0)
})
