import { describe, expect, it } from 'vitest'
import { itemDetailRows } from './item-detail-rows.mjs'

function format(item, existing = []) {
  const rows = [...existing]
  itemDetailRows({ itemType: 'item', ...item }, (label, value, path, link) => rows.push({ label, value, path, link }), rows)
  return rows
}
const value = (rows, label) => rows.find(row => row.label === label)?.value

describe('itemDetailRows', () => {
  it('preserves zero worn encumbrance without implying missing carried encumbrance is zero', () => {
    expect(format({ equippedEncumbrance: 0 })).toEqual([
      { label: 'Equipped encumbrance', value: 0, path: 'equippedEncumbrance', link: undefined },
    ])
    const rows = format({ encumbrance: 125, equippedEncumbrance: 0, itemFlags: { names: ['MedicalKit'], unknownMask: 65536 } })
    expect(value(rows, 'Carried encumbrance')).toBe(125)
    expect(value(rows, 'Item flags')).toBe('Medical Kit, Unknown bits 0x10000')
  })

  it('prioritizes explicit mount reload and does not confuse a duration with a rate', () => {
    const rows = format({ mountData: { reloadDuration: 4, firingDuration: 1.5 }, itemTiming: { reloadTime: 3.2 } })
    expect(value(rows, 'Reload')).toBe('4 s')
    expect(value(rows, 'Mounted firing duration')).toBe('1.5 s')
    expect(value(rows, 'Fire rate')).toBeUndefined()
    expect(value(format({ itemTiming: { shotInterval: 0.2, reloadActivityDuration: 3.5 } }), 'Fire rate')).toBe('300 rounds/min')
  })

  it('converts ammo and component ranges from cm and leaves existing damage alone', () => {
    const rows = format({
      ammoData: { damage: 300, accuracyRadius: 200, explosionRadius: 175 },
      utilityData: { minDistance: 4500, maxDistance: 8000 },
      weaponData: { maximumRange: 0, maximumReachability: 0, stabilityCostPerShot: 0.72 },
      itemAmmo: ['AmmoA', 'AmmoB'],
    }, [{ label: 'Damage', value: '300 (High Explosive)' }])
    expect(value(rows, 'Explosion radius')).toBe('1.75 m')
    expect(value(rows, 'Ammo accuracy radius')).toBe('2 m')
    expect(value(rows, 'Range')).toBe('45 m–80 m')
    expect(value(rows, 'Stability cost per shot (raw)')).toBe('0.72')
    expect(rows.filter(r => r.label === 'Damage')).toHaveLength(1)
    expect(rows.find(r => r.label === 'Ammo').link.map(x => x.code)).toEqual(['AmmoA', 'AmmoB'])
  })
})
