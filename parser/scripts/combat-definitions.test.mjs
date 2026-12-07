import { describe, expect, it } from 'vitest'
import { combatDefinitionDetails } from './combat-definitions.mjs'

const ROOT = 'War/Content/Blueprints/'
const ref = (path, type, name, i = 0) => ({ ObjectPath: `${ROOT}${path}.${i}`, ObjectName: `${type}'${name}'` })
const blueprint = (name, Properties, entries = [], classFields = {}) => [
  { Type: 'BlueprintGeneratedClass', Name: `${name}_C`, ...classFields },
  { Name: `Default__${name}_C`, Type: `${name}_C`, Properties },
  ...entries,
]
const fixture = sources => {
  const resolveRef = p => sources[p.split('.')[0].slice(ROOT.length)]
  return { resolveRef }
}

describe('public combat definitions', () => {
  it('resolves inherited structure seats by GUID and retains explicit false and zero overrides', () => {
    const p = 'Structures/Base', c = 'Structures/Derived', m = 'Structures/Mount'
    const base = blueprint('Base', {}, [
      { Name: 'SCS', Properties: { AllNodes: [ref(p, 'SCS_Node', 'Node', 3)] } },
      { Name: 'Node', Properties: { VariableGuid: 'GUID', InternalVariableName: 'Station', ComponentTemplate: ref(p, 'StructureSeatComponent', 'Seat', 4) } },
      { Type: 'StructureSeatComponent', Name: 'Seat', Properties: { MountCodeName: 'Mortar', bIsWoundable: true, bIsExposed: false,
        Index: 0, MountComponent: ref(m, 'BlueprintGeneratedClass', 'Mount_C') } },
    ], { Properties: { SimpleConstructionScript: ref(p, 'SimpleConstructionScript', 'SCS', 2) } })
    const derived = blueprint('Derived', { CodeName: 'Derived' }, [
      { Name: 'Handler', Properties: { Records: [{ ComponentKey: { AssociatedGuid: 'GUID', SCSVariableName: 'Station' }, ComponentTemplate: ref(c, 'StructureSeatComponent', 'SeatOverride', 3) }] } },
      { Type: 'StructureSeatComponent', Name: 'SeatOverride', Properties: { bIsWoundable: false, bCanFireWeapon: true } },
    ], { SuperStruct: ref(p, 'BlueprintGeneratedClass', 'Base_C'), Properties: { InheritableComponentHandler: ref(c, 'InheritableComponentHandler', 'Handler', 2) } })
    const options = { ...fixture({ [p]: base, [c]: derived }), mountData: { MORTAR: {} } }
    const expected = { station: 'Station', mountCodeName: 'Mortar', mountRowCodeName: 'MORTAR', index: 0, canFireWeapon: true,
      isWoundable: false, isExposed: false, mountComponentKey: `${ROOT}${m}#Mount_C` }
    expect(combatDefinitionDetails(derived, { ...options, codeName: 'Derived', item: { itemType: 'structure' } })).toEqual({ mountSeatDefinitions: [expected] })
  })

  it('joins a grenade through explicit component references and keeps gas, impulse, and projectile fuse separate', () => {
    const p = 'Items/BPProjectile', c = 'Items/BPComponent', e = 'Items/BPForce', g = 'Items/BPVolume'
    const owner = blueprint('Pickup', { ItemComponentClass: ref(c, 'BlueprintGeneratedClass', 'BPComponent_C') })
    const { resolveRef } = fixture({
      [c]: blueprint('BPComponent', { GrenadeClass: ref(p, 'BlueprintGeneratedClass', 'BPProjectile_C'), ThrowingStabilityInfo: { YawPeneltyPct: 0 } }),
      [p]: blueprint('BPProjectile', { ExplosiveCodeName: 'Grenade', FuseTimer: 4, bImpactsWater: false,
        ExplosionTemplate: ref(e, 'BlueprintGeneratedClass', 'BPForce_C'), PainVolumeTemplate: ref(g, 'BlueprintGeneratedClass', 'BPVolume_C'),
        CollisionComp: ref(p, 'SphereComponent', 'Collider', 2) }, [{ Type: 'SphereComponent', Name: 'Collider', Properties: { SphereRadius: 2 } }]),
      [e]: blueprint('BPForce', {}, [{ Type: 'RadialForceComponent', Name: 'Force', Outer: ref(e, 'BlueprintGeneratedClass', 'BPForce_C'),
        Properties: { Radius: 10, ImpulseStrength: 20, ObjectTypesToAffect: ['ObjectTypeQuery4'] } }]),
      [g]: blueprint('BPVolume', { Damage: 2, Radius: 5, InitialLifeSpan: 3 }),
    })
    const out = combatDefinitionDetails(owner, { resolveRef, codeName: 'Grenade', item: { itemType: 'item' }, grenadeData: { Grenade: { GrenadeFuseTimer: 3 } } })
    expect(out.grenadeDefinition).toEqual({ projectile: { projectileClass: 'Projectile', explosiveCodeName: 'Grenade', fuseTimer: 4, impactsWater: false, sphereRadius: 2 },
      gasVolume: { damage: 2, radius: 5, initialLifeSpan: 3 }, explosionForce: { radius: 10, impulseStrength: 20, objectTypesToAffect: ['ObjectTypeQuery4'] },
      throwingStability: { yawPenaltyPct: 0 } })
  })

  it('keeps ship caps and inherited aircraft control fields distinct from table values', () => {
    const ship = blueprint('Ship', { Ballasts: [{ Type: 'EBallastType::Main', FloodRate: 0.05, BlowRateNoElectricity: 0, FloodPercent: 0.1 }],
      bCanMoveUnderBridges: false, MaxCrushDamageInterval: 10, MinCrushDamageInterval: 15 })
    const air = blueprint('Air', { DriverType: 'EAirDriverType::Bomber', bCanFireWithLandingGearDown: false,
      WeaponConfigs: [{ WeaponCodeName: 'Cannon', ConvergenceDistance: 500, MaxDeviation: 0, ProjectileFX: 'not gameplay' }] })
    const env = fixture({})
    expect(combatDefinitionDetails(ship, { ...env, codeName: 'Ship', item: { itemType: 'vehicle' }, shipData: { Ship: {} } }).shipDefinition)
      .toEqual({ ballasts: [{ type: 'EBallastType::Main', floodRate: 0.05, blowRateNoElectricity: 0 }], canMoveUnderBridges: false, minCrushDamageInterval: 15, maxCrushDamageInterval: 10 })
    expect(combatDefinitionDetails(air, { ...env, codeName: 'Air', item: { itemType: 'vehicle' }, airData: { Air: {} } }).aircraftDefinition)
      .toEqual({ driverType: 'EAirDriverType::Bomber', canFireWithLandingGearDown: false, fixedWeapons: [{ weaponCodeName: 'Cannon', convergenceDistance: 500, maxDeviation: 0 }] })
  })
})
