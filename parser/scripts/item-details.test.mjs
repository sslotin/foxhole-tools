import { describe, expect, it } from 'vitest'
import enums from './overrides/game-enums.json' with { type: 'json' }
import { itemDetails } from './item-details.mjs'

const graph = {
  pickupBase: { EquippedEncumbrance: 0 },
  componentBase: { [`ActivityStateInfos[${enums.ECharacterActivityState.Reloading}]`]: { Duration: 3.5 } },
  gun: { parent: 'componentBase', FiringRate: 0.2, [`ActivityStateInfos[${enums.ECharacterActivityState.Firing}]`]: { IsLooping: true, Duration: 0.9 } },
  damage: { TankArmourPenetrationFactor: 1.5, bApplyTankArmourAngleRangeBonuses: false, DisplayName: { SourceString: 'Armour Piercing' } },
  'War/Content/Blueprints/Character/BPUniforms': [
    { Name: 'Default__BPUniforms_C', Properties: { [`Data[${enums.EUniformType.ArmourC}]`]: {
      ItemHolderCapacity: 4,
      StackFilter: enums.EItemFlags.LightKineticAmmo,
      EncumbranceModifier: 0.75,
      bAllowLargeItemUsage: false,
      DamageMitigation: [{ Key: 'EDamageType::LightKinetic', Value: { Mitigation: 0.55 } }],
    } } },
  ],
}
const context = {
  resolveRef: path => graph[path],
  collectProperties,
  codeName: 'Item', item: { itemType: 'item' },
}
function collectProperties(source, keys) {
  return { ...(source.parent ? collectProperties(graph[source.parent], keys) : null),
    ...Object.fromEntries(keys.filter(k => Object.hasOwn(source, k)).map(k => [k, source[k]])) }
}

describe('itemDetails', () => {
  it('collects explicit and inherited weight and decodes reflected item flags without discarding unknown bits', () => {
    const unknown = 0x10000
    const mask = enums.EItemFlags.Default | enums.EItemFlags.MedicalKit | unknown
    expect(itemDetails({ parent: 'pickupBase', ItemFlagsMask: mask }, context)).toEqual({
      equippedEncumbrance: 0,
      itemFlags: { mask, names: ['Default', 'MedicalKit'], unknownMask: unknown },
    })
    expect(itemDetails({}, context)).toEqual({})
  })

  it('joins an indexed uniform row by reflected type, preserving false and per-damage mitigation', () => {
    const { uniformData } = itemDetails({ UniformType: 'EUniformType::ArmourC' }, context)
    expect(uniformData).toMatchObject({
      type: 'ArmourC', itemHolderCapacity: 4, stackFilter: { names: ['LightKineticAmmo'] }, encumbranceModifier: 0.75,
      allowLargeItemUsage: false, damageMitigation: [{ damageType: 'LightKinetic', mitigation: 0.55 }],
    })
    expect(itemDetails({ UniformType: 'EUniformType::MAX' }, context)).toEqual({})
  })

  it('keeps inherited reload activity duration separate from firing activity and timed shots', () => {
    const pickup = { ItemComponentClass: { ObjectPath: 'gun' } }
    expect(itemDetails(pickup, context).itemTiming).toEqual({
      firingActivityDuration: 0.9, reloadActivityDuration: 3.5, shotInterval: 0.2, firingMode: 'Automatic',
    })
  })

  it('links only the named, matching ammo backpack while retaining internal payload stats', () => {
    const pickup = { ItemComponentClass: { ObjectPath: 'torch' } }
    const item = { itemType: 'item', itemComponent: { compatibleAmmoCodeName: 'InternalFuel' } }
    const ammoData = { InternalFuel: { Damage: 5 } }
    const packages = {
      torch: { BackpackCodeName: 'Pack' },
      'War/Content/Blueprints/ItemPickups/BPPackPickup.0': { CodeName: 'Pack', ItemComponentClass: { ObjectPath: 'pack' } },
      pack: { ProvidedAmmoName: 'InternalFuel' },
    }
    const details = () => itemDetails(pickup, { ...context, item, ammoData, resolveRef: path => packages[path] })
    expect(details()).toEqual({ itemAmmo: ['Pack'], ammoStats: { damage: 5 } })
    packages.pack.ProvidedAmmoName = 'OtherFuel'
    expect(details().itemAmmo).toEqual(['InternalFuel'])
    packages.torch.BackpackCodeName = 'Missing'
    expect(details().itemAmmo).toEqual(['InternalFuel'])
  })

  it('resolves unique ammo case without guessing damage or penetration for multi-ammo', () => {
    const ammoData = { RpgAmmo: { Damage: 550, ExplosionRadius: 175, DamageType: { ObjectPath: 'damage' } } }
    const item = { itemType: 'item', itemComponent: { compatibleAmmoCodeNames: ['RPGAmmo'] } }
    expect(itemDetails({}, { ...context, item, ammoData })).toEqual({
      itemAmmo: ['RpgAmmo'],
      ammoStats: { damage: 550, explosionRadius: 175, damageType: { displayName: 'Armour Piercing' } },
      ammoPenetration: { tankArmourPenetrationFactor: 1.5, applyTankArmourAngleRangeBonuses: false },
    })
    item.itemComponent.compatibleAmmoCodeNames.push('OtherAmmo')
    expect(itemDetails({}, { ...context, item, ammoData })).toEqual({ itemAmmo: ['RpgAmmo', 'OtherAmmo'] })
  })
})
