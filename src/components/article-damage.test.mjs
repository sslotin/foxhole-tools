import { expect, it } from 'vitest'
import { articleDamage } from './article-damage.mjs'

it('re-sorts changed ammo and groups from authored order, sharing only unaffected rows', () => {
  const ammo = [
    { code: 'A', label: 'First', damageType: 'Explosive', toKill: 2, mult: 0 },
    { code: 'B', label: 'Second', damageType: 'Explosive', toKill: 5, mult: 0 },
    { code: 'C', damageType: 'IncendiaryHighExplosive', toKill: 3 },
    { code: 'D', damageType: 'Incendiary', toKill: 1 },
  ]
  const { rowsFor, options } = articleDamage([{ destruction: { health: 100, disablePercent: 0.5, ammo } }],
    { A: { radiusCm: 200 }, D: { radiusCm: 100 } })
  expect(options.map(a => a.code)).toEqual(['A'])
  const order = rows => rows.map(group => group.ammo.map(a => a.code))
  const baseline = rowsFor()
  expect(order(baseline)).toEqual([['C'], ['B', 'A']])
  const tie = rowsFor('A', 20)
  expect(order(tie)).toEqual([['A', 'B'], ['C']])
  expect(tie[0].ammo[0].counts).toEqual([{ toKill: 5, toDisable: 3 }])
  expect(tie[1]).toBe(baseline[0])
  expect(rowsFor('A', 0)[0].ammo[0].counts[0].toKill).toBeNull()
  expect(order(rowsFor('A', null))).toEqual([['C'], ['B', 'A']])
  expect(ammo[0].toKill).toBe(2)
})
