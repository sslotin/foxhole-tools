import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildImpactProfiles } from './projectile-impact.mjs'

const prefix = 'War/Content/Blueprints/'
const ref = path => ({ ObjectName: `BlueprintGeneratedClass'${path.split('/').at(-1)}_C'`, ObjectPath: `${prefix}${path}.0` })
const native = name => ({ ObjectName: `Class'${name}'`, ObjectPath: '/Script/War' })
const raw = { Damage: 550, ExplosionRadius: 175, DamageInnerRadius: 0, DamageFalloff: 0 }
let dir
function file(path, data) {
  const target = join(dir, `${path}.json`)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, JSON.stringify(data))
}
function bp(path, properties, parent = native('WarProjectile'), extras = []) {
  const name = `${path.split('/').at(-1)}_C`
  file(path, [{ Type: 'BlueprintGeneratedClass', Name: name, SuperStruct: parent }, { Name: `Default__${name}`, Properties: properties }, ...extras])
}
function table(name, rows) { file(`Data/BP${name}DynamicData`, [{ Rows: rows }]) }
function item(name, properties) {
  bp(`ItemPickups/${name}`, { CodeName: name, DisplayName: { SourceString: name }, Description: { SourceString: name },
    Icon: { ObjectPath: 'Icon' }, ItemComponentClass: ref(`Items/${name}Component`) })
  bp(`Items/${name}Component`, properties)
}
function seat(name, properties) { return { Type: 'VehicleSeatComponent', Name: name, Properties: properties } }
function build() { return buildImpactProfiles({ blueprintsRoot: dir }) }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'foxhole-impact-'))
  for (const d of ['ItemPickups', 'Vehicles', 'Structures']) mkdirSync(join(dir, d))
  table('Ammo', { Payload: raw })
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('buildImpactProfiles', () => {
  it('uses inherited fired payload and bump override, not consumed ammo or package names', () => {
    bp('Items/Parent', { ExplosiveCodeName: 'pAYLOAD', ExplosionImpactBumpDistance: 12 })
    bp('Items/Fired', { AutoDetonateTime: 2 }, ref('Items/Parent'))
    item('Weapon', { ProjectileClasses: [ref('Items/Fired')], MultiAmmo: { CompatibleAmmoNames: ['StockCode'] } })
    expect(build()).toEqual({ Payload: expect.objectContaining({
      bumpCm: 12, root: 'WarProjectile', path: `${prefix}Items/Fired`, source: `${prefix}Items/Parent`, automatic: true,
    }) })
  })

  it('uses the native direct-contact wrapper despite raw inner radius/falloff or downward projection', () => {
    table('Ammo', { Payload: raw, Orphan: raw, Timed: { ...raw, DamageInnerRadius: 20, DamageFalloff: 200 }, Deep: { ...raw, DamageInnerRadius: 20, DamageFalloff: 200 } })
    bp('Items/Thrown', { ExplosiveCodeName: 'Payload', bProjectImpactDownward: true })
    bp('Items/Orphan', { ExplosiveCodeName: 'Orphan' })
    bp('Items/Timer', { ExplosiveCodeName: 'Timed', FuseTimer: 2 }, native('TimedProjectile'))
    bp('Items/Deep', { ExplosiveCodeName: 'Deep' })
    item('Weapon', { GrenadeClasses: ['Thrown', 'Timer', 'Deep'].map(x => ref(`Items/${x}`)) })
    expect(build()).toEqual({ Payload: expect.objectContaining({ bumpCm: 8, automatic: true }), Deep: expect.objectContaining({ bumpCm: 8, automatic: true }) })
  })

  it('offers actual bomb payloads as optional ground contact, not automatic damage', () => {
    table('Vehicle', { Live: {} })
    bp('Items/Bomb', { ExplosiveCodeName: 'Payload' }, native('AirBombProjectile'))
    bp('Vehicles/Live', { CodeName: 'Live', BombProjectileClass: ref('Items/Bomb') }, native('Vehicle'))
    expect(build()).toEqual({ Payload: expect.objectContaining({ bumpCm: 8, root: 'AirBombProjectile', automatic: false }) })
  })

  it('rejects conflicting reachable delivery but not unregistered or disabled mounts', () => {
    table('Vehicle', { Live: {} })
    bp('Items/Fired', { ExplosiveCodeName: 'Payload' })
    bp('Items/Other', { ExplosiveCodeName: 'Payload', ExplosionImpactBumpDistance: 12 })
    bp('Vehicles/Mount', { ProjectileClass: ref('Items/Other') })
    item('Weapon', { ProjectileClass: ref('Items/Fired') })
    bp('Vehicles/Orphan', { CodeName: 'Orphan' }, native('Vehicle'), [seat('Gunner', { MountComponent: ref('Vehicles/Mount') })])
    bp('Vehicles/Live', { CodeName: 'Live' }, native('Vehicle'), [seat('Gunner', { MountComponent: ref('Vehicles/Mount'), bIsEnabled: false })])
    expect(build().Payload.bumpCm).toBe(8)
    bp('Vehicles/Live', { CodeName: 'Live' }, native('Vehicle'), [seat('Gunner', { MountComponent: ref('Vehicles/Mount') })])
    expect(build()).toEqual({})
  })

  it('requires an actual deployed mount and rejects a competing static explosive route', () => {
    bp('Items/Fired', { ExplosiveCodeName: 'Payload' })
    bp('Items/Static', { ExplosiveCodeName: 'Payload' }, native('Explosive'))
    bp('Structures/Mount', { ProjectileClass: ref('Items/Fired') })
    bp('Structures/Deployed', { CodeName: 'Deployed' }, native('Structure'), [seat('Gunner', { MountComponent: ref('Structures/Mount') })])
    expect(build()).toEqual({})
    item('Deployable', { DeployCodeName: 'deployed' })
    expect(build().Payload.bumpCm).toBe(8)
    item('Charge', { ExplosiveClass: ref('Items/Static') })
    expect(build()).toEqual({})
  })
})
