import { expect, it } from 'vitest'
import { worldStructure } from './world-structures.mjs'
import metadata from '../data/metadata.json' with { type: 'json' }
import resources from '../data/resource-fields.json' with { type: 'json' }

it('requires a distinct intact bridge class and matching dynamic row, not just a name', () => {
  const props = {
    CodeName: 'TrainBridgeA', DisplayName: { SourceString: 'Drawbridge' }, MaxHealth: 3250,
    Icon: { ObjectPath: 'War/Content/Textures/UI/StructureIcons/TrainBridgeIcon.0' },
    BaseStructureClass: { ObjectPath: 'War/Content/Blueprints/Structures/BPDestroyedTrainBridgeA.0' },
  }
  const data = [
    { Type: 'BlueprintGeneratedClass', Name: 'Bridge_C', SuperStruct: { ObjectName: "Class'Drawbridge'" } },
    { Name: 'Default__Bridge_C', Properties: props },
  ]
  const row = { MaxHealth: 3250 }
  expect(worldStructure(data, props, row)).toEqual({ displayName: 'Train Bridge A', bridge: true })
  expect(worldStructure(data, { ...props, BaseStructureClass: undefined }, row)).toBeUndefined()
  expect(worldStructure(data, { ...props, CodeName: 'TrainBridgeB' }, row)).toBeUndefined()
  expect(worldStructure(data, props, { MaxHealth: 0 })).toBeUndefined()
  expect(worldStructure(data, props, { MaxHealth: 4200 })).toBeUndefined()
})

it('keeps build and repair amounts separate and does not infer armor from the husk', () => {
  expect(metadata.TrainBridgeA).toMatchObject({
    description: null, armourType: null, validBuildTools: ['Hammer'],
    structureData: { maxHealth: 3250, repairCost: 250 },
    buildCost: [{ codeName: 'Cloth', quantity: 200 }],
    huskData: { codeName: 'DestroyedTrainBridgeA', armourType: 'WorldStructureHusk' },
  })
  expect(metadata.TrainBridgeA.destruction).toBeUndefined()
  expect(metadata.ConcreteBridge.destruction.armourType).toBe('Tier3Structure')
  for (const code of ['DrawbridgeWood', 'TrainBridgeB', 'WoodBridge', 'DestroyedDrawbridgeA', 'DrawbridgeABuildSite']) {
    expect(metadata[code]).toBeUndefined()
  }
})

it('uses the referenced primary node for each field and never exposes sentinel HP', () => {
  for (const [code, field] of Object.entries(resources.fields)) {
    expect(metadata[code].resourceField).toEqual({ primaryMaterial: resources.nodes[field.primaryNodeId].pickup.codeName, ...field.settings })
    expect(metadata[code].maxHealth).toBeUndefined()
    expect(metadata[code].destruction).toBeUndefined()
  }
})
