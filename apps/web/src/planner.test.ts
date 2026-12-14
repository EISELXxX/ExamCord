import { expect, it } from 'vitest'
import { allocate, changeScore, limits, sum, variants, type Plan } from './planner'
const rows = [50, 50, 20, 10, 10].map((max, i) => ({
  code: String(i),
  title: String(i),
  max,
  min: i < 3 ? 5 : 3,
  samples: [] as number[],
}))
const base: Plan = {
  target: 125,
  scores: [46, 44, 17, 9, 9],
  locked: rows.map(() => false),
  manual: [42, 39, 15, 8, 8],
  date: '',
}
it('respects every lock combination and all achievable totals', () => {
  for (let mask = 0; mask < 32; mask++) {
    const p = { ...base, locked: rows.map((_, i) => Boolean(mask & (1 << i))) }
    const [lo, hi] = limits(rows, p)
    for (let target = lo; target <= hi; target++) {
      const v = allocate(rows, { ...p, target }, p.scores)!
      expect(sum(v)).toBe(target)
      expect(
        v.every((n, i) => n >= rows[i].min && n <= rows[i].max && (!p.locked[i] || n === p.scores[i])),
      ).toBe(true)
    }
    expect(allocate(rows, { ...p, target: hi + 1 }, p.scores)).toBeNull()
    expect(allocate(rows, { ...p, target: lo - 1 }, p.scores)).toBeNull()
  }
})
it('rebalances the remainder and waits for complete evidence', () => {
  const p = changeScore(rows, base, 0, 50)
  expect(p.scores[0]).toBe(50)
  expect(sum(p.scores)).toBe(125)
  expect(variants(rows, p).personal).toBe(true)
  const empty = { ...p, manual: rows.map(() => null) }
  expect(variants(rows, empty).personal).toBe(false)
  expect(
    variants(
      rows.map((r) => ({ ...r, samples: [r.max, r.max - 2, r.max - 3] })),
      empty,
    ).personal,
  ).toBe(true)
})
