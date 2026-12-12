import { describe, it, expect } from 'vitest'
import { revealCircle, canAnimate } from './motion'

describe('motion preferences', () => {
  it('honours either way to reduce motion', () => {
    expect(canAnimate(false, false)).toBe(true)
    expect(canAnimate(false, true)).toBe(false)
    expect(canAnimate(true, false)).toBe(false)
    expect(canAnimate(true, true)).toBe(false)
  })
  it('covers the furthest corner from any theme trigger', () => {
    for (const [w, h, x, y] of [
      [390, 844, 365, 36],
      [1440, 940, 113, 744],
      [320, 560, 160, 280],
    ]) {
      const radius = revealCircle(w, h, x, y)
      const farthest = Math.max(...[0, w].flatMap((a) => [0, h].map((b) => Math.hypot(x - a, y - b))))
      expect(radius).toBeGreaterThanOrEqual(farthest)
      expect(radius - farthest).toBeLessThan(2)
    }
  })
})
