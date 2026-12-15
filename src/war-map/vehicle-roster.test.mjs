import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import catalog from '../../parser/data/metadata.json' with { type:'json' }
import { activeVehicle, routeChoices } from './route-choices.mjs'
import { routeProfiles, vehicleOptions, vehicleProfile } from './routing-profiles.mjs'

const graph = { profiles:routeProfiles }
const ids = (team, mode) => vehicleOptions(team, mode).map(option => option.id)

it('pins the faction truck and common freighter, keeping rail and infantry on land', () => {
  for (const team of [undefined, 'WARDENS', 'COLONIALS']) {
    const land = vehicleOptions(team, 'land')
    const colonial = team === 'COLONIALS'
    expect(land[0].id).toBe(colonial ? 'land:TruckC' : 'truck-empty')
    expect(land[0].label).toBe(catalog[colonial ? 'TruckC' : 'TruckW'].displayName)
    expect(vehicleOptions(team, 'water')[0]).toMatchObject({ id:'freighter', label:catalog.Freighter.displayName })
    expect(ids(team, 'land')).toEqual(expect.arrayContaining(['flatbed', 'walk', 'sprint', 'land:Bicycle']))
    expect(land.filter(o => o.mode === 'rail').map(o => o.id)).toEqual(['big-train-forward', 'small-train-forward'])
    expect(land.filter(o => [catalog.TruckW.displayName, catalog.TruckC.displayName].includes(o.label)).map(o => o.id))
      .toEqual(team === 'WARDENS' ? ['truck-empty'] : colonial ? ['land:TruckC'] : ['truck-empty', 'land:TruckC'])
    expect(ids(team, 'land')).not.toContain('truck-loaded')
    expect(activeVehicle(routeChoices(team, 'land', false), 'truck-loaded')).toEqual(land[0])
    expect(routeChoices(team, 'land', true)).toEqual([land[0]])
    expect(activeVehicle(routeChoices(team, 'land', true), 'flatbed')).toEqual(land[0])
    expect(routeChoices(team, 'water', true).map(o => o.id)).toEqual(['freighter', 'barge'])
  }
})

it('includes both factions and neutrals exactly once, with catalog names and qualified rates', () => {
  const pinned = {
    'truck-empty':'TruckW', flatbed:'FlatbedTruck', 'big-train-forward':'TrainEngine', 'small-train-forward':'SmallTrainEngine',
    freighter:'Freighter', barge:'Barge', motorboat:'Motorboat',
  }
  for (const mode of ['land', 'water']) {
    const options = vehicleOptions(undefined, mode)
    const warden = new Set(ids('WARDENS', mode)), colonial = new Set(ids('COLONIALS', mode))
    expect(new Set(options.map(o => o.id)).size).toBe(options.length)
    expect(new Set(options.map(o => o.label)).size).toBe(options.length)
    expect(new Set([...warden, ...colonial])).toEqual(new Set(options.map(o => o.id)))
    for (const { id, label, icon, disabled } of options) {
      expect(existsSync(`public${icon}`), icon).toBe(true)
      if (id === 'walk' || id === 'sprint') {
        expect(label).toBe(id === 'walk' ? 'Walking' : 'Sprinting')
        expect(vehicleProfile(graph, id).speed.road.mps).toBe(id === 'walk' ? 5 : 7.25)
        continue
      }
      const code = pinned[id] ?? id.split(':')[1]
      const native = catalog[code]
      expect(label).toBe(native.displayName)
      expect(icon).toBe(`/icons/${code}.png`)
      expect(warden.has(id)).toBe(native.warden !== false)
      expect(colonial.has(id)).toBe(native.warden !== true)
      if (pinned[id]) continue
      const profile = vehicleProfile(graph, id)
      if (disabled) {
        expect(profile).toBeUndefined()
      } else {
        expect(profile).toMatchObject({ id, label, mode })
        for (const [kind, { mps }] of Object.entries(profile.speed)) {
          expect(mps).toBe(native.vehicleSpeed[kind === 'terrain' ? 'offRoad' : kind])
        }
      }
    }
  }
})

it.each([
  [undefined, 'OfficerUniformW', 'Officer’s Regalia', 'SoldierUniformW', 'Infantry Battledress'],
  ['WARDENS', 'OfficerUniformW', 'Officer’s Regalia', 'SoldierUniformW', 'Infantry Battledress'],
  ['COLONIALS', 'OfficerUniformC', 'Officialis’ Attire', 'SoldierUniformC', 'Legionary Fatigues'],
])('uses faction uniform icons without changing the walking and sprinting options (%s)', (team, walk, walkName, sprint, sprintName) => {
  const land = routeChoices(team, 'land', false)
  const flatbed = land.findIndex(o => o.id === 'flatbed')
  const uniforms = [['walk', 'Walking', walk, walkName], ['sprint', 'Sprinting', sprint, sprintName]]
  expect(land.slice(flatbed + 1, flatbed + 3)).toEqual(uniforms.map(([id, label, code]) => ({
    id, label, mode:'land', icon:`/icons/${code}.png`,
  })))
  for (const [, , code, displayName] of uniforms) {
    expect(catalog[code]).toMatchObject({ displayName, warden:team !== 'COLONIALS' })
    expect(existsSync(`public/icons/${code}.png`)).toBe(true)
  }
})

it('uses separate land and swim profiles on eligible graphs, never raw ship movement inputs', () => {
  const water = { profiles:routeProfiles.filter(p => p.mode === 'water') }
  for (const code of ['LandingCraftW', 'LandingCraftC', 'LandingCraftOffensiveC']) {
    expect(vehicleProfile(graph, `land:${code}`).speed).toMatchObject({ road:{ quality:'estimate' }, terrain:{ quality:'estimate' } })
    expect(vehicleProfile(water, `land:${code}`)).toBeUndefined()
    expect(vehicleProfile(water, `water:${code}`).speed).toEqual({ water:{ mps:6, quality:'cap', source:`U68 ${code}: MaxSwimSpeed` } })
  }
  expect(ids(undefined, 'water')).toEqual(expect.arrayContaining(['water:ScoutVehicleUtilityW', 'water:LargeShipStorageShip', 'water:FreighterLight']))
  expect(vehicleOptions(undefined, 'water').filter(o => !o.disabled).map(o => o.id).sort()).toEqual([
    'barge', 'freighter', 'motorboat', 'water:LandingCraftC', 'water:LandingCraftOffensiveC', 'water:LandingCraftW',
  ])
})

it('omits relics, event walkers and unsupported ground estimates', () => {
  const land = vehicleOptions(undefined, 'land')
  const relics = Object.keys(catalog).filter(code => catalog[code].itemType === 'vehicle' &&
    catalog[code].buildCost?.some(cost => cost.codeName === 'RelicMaterials'))
  expect(relics).toHaveLength(5)
  for (const mode of ['land', 'water']) {
    const choices = ids(undefined, mode)
    for (const code of [...relics, 'RelicAPC']) {
      expect(choices).not.toContain(`${mode}:${code}`)
      expect(vehicleProfile(graph, `${mode}:${code}`)).toBeUndefined()
    }
  }
  for (const code of ['Mech', 'MechW', 'TruckResourceW', 'TrailerLiquid', 'AircraftWaterW']) {
    expect(land.some(o => o.id === `land:${code}`)).toBe(false)
    expect(vehicleProfile(graph, `land:${code}`)).toBeUndefined()
  }
})

it('preserves graph-specific legacy speeds, identity and labels without expanding graph validation', () => {
  expect(routeProfiles).toHaveLength(11)
  expect(vehicleProfile(graph, 'small-train-reverse').speed.rail.mps).toBe(2)
  const loaded = routeProfiles.find(p => p.id === 'truck-loaded')
  expect(vehicleProfile(graph, loaded.id)).toBe(loaded)
  expect(loaded.label).toBe('loaded truck')
  expect(vehicleProfile(graph, 'freighter')).toBeUndefined()
  const ship = { id:'freighter', mode:'water', label:'freighter', speed:{ water:{ mps:3 } } }
  expect(vehicleProfile({ profiles:[ship] }, 'freighter')).toBe(ship)
  expect(vehicleProfile({ profiles:[ship] }, 'motorboat')).toBeUndefined()
  expect(vehicleProfile(graph, 'unknown')).toBeUndefined()
})
