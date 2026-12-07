import { describe, expect, it } from 'vitest'
import { deployedMount } from './deployed-mount.mjs'
import metadata from '../data/metadata.json' with { type: 'json' }

describe('tripod pickups resolve their deployed seat, not their pickup row', () => {
  it('derives the Daucus mount and all compatible grenade-launcher rounds', () => {
    const v = metadata.ISGTC
    expect(v.deployedMount.rowCodeName).toBe('InfantrySupportGun')
    expect(v.itemAmmo).toEqual(['MiniTankAmmo'])
    expect(v.mountData).toMatchObject({maxDistance:4000,reloadDuration:3,maxAmmo:1})
    expect(metadata.GrenadeLauncherTC.itemAmmo.length).toBeGreaterThan(1)
    expect(metadata.GrenadeLauncherTC.ammoStats).toBeUndefined()
  })
  it('rejects a foreign or ambiguous seat instead of taking the first', () => {
    const pkg='War/Content/Blueprints/Structures/BPPlaced'
    const node={Type:'SCS_Node',Properties:{ComponentTemplate:{ObjectPath:`${pkg}.2`,ObjectName:"StructureSeatComponent'Placed:Slot'"}}}
    const asset=[{Name:'Default__BPPlaced_C',Properties:{CodeName:'Placed'}}, node, {Name:'Slot',Type:'StructureSeatComponent',Properties:{MountCodeName:'Gun',MountComponent:{ObjectPath:'gun.0'}}}]
    const lookup=key=>key.startsWith(pkg)?asset:[{}]
    const run=()=>deployedMount('Placed',lookup,()=>({AmmoName:'Round'}))
    expect(run()).toMatchObject({rowCodeName:'Gun',ammoCodeNames:['Round']})
    asset.push(node); expect(run()).toBeUndefined(); asset.pop()
    node.Properties.ComponentTemplate.ObjectPath='OtherPackage.2';expect(run()).toBeUndefined()
  })
})
