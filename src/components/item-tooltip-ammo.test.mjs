import { expect, it } from 'vitest'
import { metadata } from '../game-data.mjs'
import { ammoRelations } from './detail-layout.mjs'
import { tooltipAmmo } from './item-tooltip-ammo.mjs'

function groups(code) {
  return Object.fromEntries(tooltipAmmo(code).map(({ label, items }) => [label, items.map(item => item.code)]))
}

it('separates direct ammo, adapter rounds, optional mounts and aircraft payloads', () => {
  expect(groups('RifleW')).toEqual({ Ammo: ['RifleAmmo'], 'Grenade adapter ammo': ['GreenAsh', 'GrenadeW', 'ATLaunchedGrenadeW'] })
  expect(groups('RifleC')).toEqual({ Ammo: ['RifleAmmo'] })
  expect(groups('GreenAsh')['Via grenade adapter']).toContain('RifleW')
  expect(groups('GreenAsh')['Fired by · Weapons']).toContain('GrenadeLauncherC')
  expect(groups('GreenAsh')['Via optional mount']).toContain('GunboatC')
  expect(groups('GunboatC').Ammo).toEqual(['MortarAmmo', 'MortarAmmoSH', 'MortarAmmoFL', 'MortarAmmoFlame'])
  expect(groups('GunboatC')['Optional mount ammo'].filter(code => code === 'MGAmmo')).toHaveLength(1)
  expect(groups('AircraftScoutC')).toEqual({ Ammo: ['AircraftAmmo'], Payload: ['SurfaceWaterMine'] })
  expect(groups('SurfaceWaterMine')['Carried as payload by']).toContain('AircraftScoutC')
})

it('uses only linked variants, not similar names, cargo or production inputs', () => {
  expect(groups('MortarAT')).toEqual({ Ammo: ['MortarAmmoAT'] })
  expect(groups('Mortar').Ammo).not.toContain('MortarAmmoAT')
  expect(groups('RPGTW')).toEqual({ Ammo: ['RpgAmmo'] })
  expect(groups('MediumTankW')).toEqual({ Ammo: ['LightTankAmmo', 'ATAmmo'] })
  expect(groups('MediumTankC')).toEqual({ Ammo: ['LightTankAmmo'] })
  expect(groups('Water')['Used by']).toEqual(expect.arrayContaining(['WaterBucket', 'AmbulanceFlameC', 'AmbulanceFlameW']))
  expect(groups('AmbulanceFlameW')).toEqual({ Uses: ['Water'] })
  for (const code of ['TruckW', 'Cloth', 'ATRPGLightC', 'AircraftBomberCFrame']) expect(tooltipAmmo(code)).toEqual([])
})

it('links actual structure mounts and faction backpacks in both directions, not AI turret damage', () => {
  for (const [user, ammo] of [['TownWSmall1', 'MortarAmmo'], ['LRArtillery', 'LRArtilleryAmmo'], ['DeployedGrenadeLauncherTC', 'GreenAsh']]) {
    expect(groups(user).Ammo).toContain(ammo)
    expect(groups(ammo)['Fired by · Structures']).toContain(user)
  }
  for (const side of ['C', 'W']) {
    expect(groups(`FlameTorch${side}`).Ammo).toEqual([`FlameBackpack${side}`])
    expect(groups(`FlameBackpack${side}`)['Fired by · Weapons']).toEqual([`FlameTorch${side}`])
  }
  for (const code of ['AAGunAI', 'CoastalGun']) expect(tooltipAmmo(code)).toEqual([])
})

it('resolves secondary structure ammo, component fallbacks and repeated stations once per owner', () => {
  const { users, loads } = ammoRelations({
    A: {}, B: {},
    Fort: { itemType: 'structure', displayName: 'Fort', armaments: [
      { kind: 'modular', ammoCodeNames: ['A'] },
      { kind: 'mount', ammoCodeNames: ['A', 'A', 'Fort', 'missing'], secondaryAmmoCodeName: 'B' },
    ] },
    Tool: { itemComponent: { compatibleAmmoCodeName: 'B', compatibleAmmoCodeNames: ['A', 'B'] } },
    Store: { cargoSlotFilters: ['A'] },
  })
  expect(loads.get('Fort').map(i => i.code)).toEqual(['A', 'B'])
  for (const ammo of ['A', 'B']) expect(users.get(ammo).map(i => [i.code, i.kind])).toEqual([['Fort', 'mount'], ['Tool', 'direct']])
})

it('shows every native link once in each direction and with its catalog name', () => {
  const { loads, users } = ammoRelations(metadata)
  for (const code of Object.keys(metadata)) {
    const shown = tooltipAmmo(code).flatMap(group => group.items)
    const expected = [...loads.get(code) ?? [], ...users.get(code) ?? []]
    expect(shown.map(i => i.code).sort(), code).toEqual([...new Set(expected.map(i => i.code))].sort())
    for (const item of shown) expect(item.name).toBe(metadata[item.code].displayName)
  }
})
