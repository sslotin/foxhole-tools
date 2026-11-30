import { describe, expect, it } from 'vitest'
import { hitCounts, linearBlastImpact } from './hit-counts.mjs'

describe('damage per impact, then whole hits', () => {
  it('calculates the linear collision-distance scenario, not a universal damage penalty', () => {
    expect(linearBlastImpact(240, 175, 0)).toBe(240)
    expect(linearBlastImpact(240, 175, 8)).toBeCloseTo(229.0286, 3)
    expect(linearBlastImpact(240, 175, 185)).toBe(0)
    expect(linearBlastImpact(240, 175, -1)).toBeNull()
    expect(hitCounts(linearBlastImpact(240, 175, 8), .75, 600).toKill).toBe(11)
  })
  it('distinguishes nominal and observed Mammon hits on barbed wire', () => {
    expect(hitCounts(240, .75, 600).toKill).toBe(10)
    expect(hitCounts(229, .75, 600).toKill).toBe(11)
  })
  it('applies resistance before discarding fractional HP damage', () => {
    expect(hitCounts(9.8, .25, 14).toKill).toBe(2) // floor(7.35), not floor(9) then 25% off
    expect(hitCounts(3, .5, 3).toKill).toBe(3)     // 1 HP off each hit, not a 1.5 HP average
  })
  it('distinguishes near-immunity, immunity, and an unknown profile', () => {
    expect(hitCounts(45, .99, 3650).toKill).toBe(3650)
    for (const resistance of [1, undefined, null]) expect(hitCounts(45, resistance, 3650).toKill).toBeNull()
    expect(hitCounts(.5, .9, 100).toKill).toBeNull()
  })
  it('does not interpret a disable sentinel as a fraction', () => {
    expect(hitCounts(20, 0, 100, .7)).toEqual({ toKill: 5, toDisable: 4 })
    expect(hitCounts(20, 0, 100, 1000).toDisable).toBeNull()
  })
})
