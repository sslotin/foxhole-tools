import { describe, expect, it } from 'vitest'
import { wikiGapVehicleIntel } from './wiki-gap-vehicle-intel.mjs'

const path = name => `War/Content/Blueprints/Vehicles/${name}`
const ref = name => ({ ObjectName: `BlueprintGeneratedClass'${name}_C'`, ObjectPath: `${path(name)}.0` })
const bp = (name, properties, parent = null) => [
  { Type: 'BlueprintGeneratedClass', Name: `${name}_C`, ClassDefaultObject: { ObjectPath: `${path(name)}.1` }, SuperStruct: parent },
  { Type: `${name}_C`, Name: `Default__${name}_C`, Properties: properties },
]

describe('public vehicle map intelligence', () => {
  it('joins a partial provider override member by member and preserves explicit zeros', () => {
    const parent = bp('Scout', { VehicleMapIntelligenceProvider: { DetectionRadius: 15000, ContainerFlags: 2, TransmitPeriodSeconds: 5 } })
    const child = bp('Variant', { VehicleMapIntelligenceProvider: { DetectionRadius: 0, ContainerFlags: 0 } }, ref('Scout'))
    const resolveRef = p => p === ref('Scout').ObjectPath ? parent : null
    expect(wikiGapVehicleIntel(child, { resolveRef })).toEqual({
      detectionRadius: 0, mapIntelContainerFlags: 0, mapIntelTargets: [], intelTransmitPeriodSeconds: 5,
    })
    expect(wikiGapVehicleIntel(bp('OtherVariant', {}, ref('Scout')), { resolveRef })).toEqual({
      detectionRadius: 15000, mapIntelContainerFlags: 2, mapIntelTargets: ['Air'], intelTransmitPeriodSeconds: 5,
    })
  })

  it('does not infer defaults, unrelated component range or anchored activation', () => {
    const asset = bp('Ship', { VehicleMapIntelligenceProvider: { ContainerFlags: 3 } })
    asset.push({ Type: 'MapIntelligenceSourceComponent', Name: 'MapIntelligenceSource_GEN_VARIABLE', Properties: { DetectionRadius: 35000 } })
    expect(wikiGapVehicleIntel(asset, { resolveRef: () => null })).toEqual({
      mapIntelContainerFlags: 3, mapIntelTargets: ['Ground', 'Air'],
    })
  })

  it('does not present a partial target list as complete or traverse a parent of the wrong identity', () => {
    const asset = bp('Variant', { VehicleMapIntelligenceProvider: { ContainerFlags: 5 } }, ref('Missing'))
    expect(wikiGapVehicleIntel(asset, { resolveRef: () => bp('Different', { VehicleMapIntelligenceProvider: { DetectionRadius: 15 } }) }))
      .toEqual({ mapIntelContainerFlags: 5 })
  })
})
