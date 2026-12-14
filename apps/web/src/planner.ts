export type Row = { code: string; title: string; min: number; max: number; samples: number[] }
export type Plan = {
  target: number
  scores: number[]
  locked: boolean[]
  manual: (number | null)[]
  date: string
}
export type PlannerData = { rows: Row[]; version: number; plan: Plan | null }
export const sum = (v: number[]) => v.reduce((a, b) => a + b, 0)
export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))
export function limits(rows: Row[], p: Plan) {
  return ['min', 'max'].map((k) =>
    sum(rows.map((r, i) => (p.locked[i] ? p.scores[i] : k === 'min' ? r.min : r.max))),
  )
}
// Integer allocation by smallest marginal quadratic cost, excluding locked scores.
export function allocate(rows: Row[], p: Plan, ideal: number[], weights = rows.map(() => 1)) {
  const values = rows.map((r, i) => (p.locked[i] ? p.scores[i] : r.min))
  let left = p.target - sum(values)
  if (left < 0) return null
  while (left-- > 0) {
    let best = -1,
      cost = Infinity
    rows.forEach((r, i) => {
      if (p.locked[i] || values[i] >= r.max) return
      const next = ((2 * (values[i] - ideal[i]) + 1) * weights[i]) / r.max
      if (next < cost) {
        best = i
        cost = next
      }
    })
    if (best < 0) return null
    values[best]++
  }
  return values
}
export function changeScore(rows: Row[], p: Plan, i: number, n: number) {
  if (p.locked[i]) return p
  const [lo, hi] = limits(rows, p),
    r = rows[i]
  const scores = [...p.scores]
  scores[i] = clamp(n, Math.max(r.min, p.target - hi + r.max), Math.min(r.max, p.target - lo + r.min))
  const fixed = { ...p, scores, locked: p.locked.map((v, j) => v || i === j) }
  return { ...p, scores: allocate(rows, fixed, scores) ?? p.scores }
}
export function estimate(r: Row) {
  if (r.samples.length < 3) return null
  const values = r.samples
  const avg = sum(values) / values.length
  return {
    avg: Math.round(avg),
    low: Math.min(...values),
    high: Math.max(...values),
    spread: (Math.max(...values) - Math.min(...values)) / r.max,
    trend: (values[0] - values[values.length - 1]) / r.max,
  }
}
export function variants(rows: Row[], p: Plan) {
  const estimates = rows.map(estimate)
  const current = rows.map((_, i) => p.manual[i] ?? estimates[i]?.avg ?? null)
  const personal = current.every((v) => v !== null)
  const balanced = rows.map((r) => (r.max * p.target) / 140)
  const variants: { label: string; scores: number[] }[] = []
  function add(label: string, ideal: number[], weights?: number[]) {
    const scores = allocate(rows, p, ideal, weights)
    if (scores && !variants.some((v) => v.scores.every((x, i) => scores[i] === x)))
      variants.push({ label, scores })
  }
  if (personal) {
    const weights = rows.map((r, i) => {
      const e = p.manual[i] === null ? estimates[i] : null
      return (1 + (e?.spread ?? 0) - clamp(e?.trend ?? 0, -0.25, 0.25)) / (1.2 - current[i]! / r.max)
    })
    add('По результатам', current as number[], weights)
  }
  add('Сбалансированный', balanced)
  rows.slice(0, 2).forEach((r, i) =>
    add(
      r.title + ' в приоритете',
      balanced.map((x, j) => (j === i ? r.max : x)),
    ),
  )
  return { current, personal, variants, estimates }
}
