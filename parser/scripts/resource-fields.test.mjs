import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractResourceFields } from './resource-fields.mjs'

const BP = 'War/Content/Blueprints/'
const native = name => ({ ObjectName: `Class'${name}'`, ObjectPath: '/Script/War' })
const classRef = (path, name = `${path.split('/').at(-1)}_C`) => ({
  ObjectName: `BlueprintGeneratedClass'${name}'`, ObjectPath: `${BP}${path}.0`,
})

function fixture(run) {
  mkdirSync('tmp', { recursive: true })
  const blueprintsRoot = mkdtempSync('tmp/resource-fields-test-')
  try {
    mkdirSync(join(blueprintsRoot, 'Resources'))
    const packages = new Map()
    function bp(path, parent, Properties) {
      const Name = `${path.split('/').at(-1)}_C`
      packages.set(BP + path, [
        { Name: 'Default__Unrelated_C', Type: 'Unrelated_C', Properties: { BaseAmount: 999 } },
        { Name, Type: 'BlueprintGeneratedClass', SuperStruct: parent },
        { Name: `Default__${Name}`, Type: Name, Properties },
      ])
      if (path.startsWith('Resources/')) writeFileSync(join(blueprintsRoot, `${path}.json`), '')
      return classRef(path)
    }
    const primary = bp('ItemPickups/BPPrimary', native('BasicItemPickup'), { CodeName: 'First', DisplayName: { SourceString: 'First material' } })
    const special = bp('ItemPickups/BPSpecial', native('BasicItemPickup'), { CodeName: 'Special' })
    const unlisted = bp('ItemPickups/BPNotItem', native('BasicItemPickup'), { CodeName: 'Structure' })
    const final = bp('Resources/BPFinal', native('Resource'), {
      ResourcePickupClass: special, BaseAmount: 8, NumNextTierResourcesToSpawn: 0, PossibleNextTierResources: [null],
    })
    const inheritedNode = bp('Other/BPParentNode', native('Resource'), { BaseAmountPerGather: 3, ResourcePickupClass: primary })
    const root = bp('Resources/BPRoot', inheritedNode, {
      BaseAmount: 19, ChanceForRareResource: 0.125, PossibleNextTierResources: [final],
    })
    bp('Resources/BPField', native('ResourceField'), {
      ResourceClass: root, CodeName: 'FieldCode', DisplayName: { SourceString: 'One Field' },
      SpawnPeriod: 2, MaxConcurrentNodes: 0, MinSpawnDistance: 400,
      bCheckTechForSecondaryResource: false, ChanceToSpawnSecondaryNormalized: 0.2,
      SecondaryResourceWeights: [{ ResourcePickupType: special, Weight: 12 }, { ResourcePickupType: unlisted, Weight: 0 }],
    })
    const wreckage = bp('ItemPickups/BPWorldPickup', native('BasicItemPickup'), { CodeName: 'World' })
    const worldFinal = bp('Resources/BPWorldFinal', native('WorldResource'), { BaseAmount: 6 })
    const worldNode = bp('Resources/BPWorldNode', native('WorldResource'), {
      ResourcePickupClass: wreckage, NumNextTierResourcesToSpawn: 0, PossibleNextTierResources: [worldFinal],
    })
    bp('Resources/BPSpawner', native('WorldResourceSpawner'), { ResourceClass: worldNode })
    bp('Resources/BPUnlinked', native('Resource'), { ResourcePickupClass: primary, BaseAmount: 2 })
    const metadata = { First: { itemType: 'item' }, Special: { itemType: 'item' }, Structure: { itemType: 'structure' }, World: { itemType: 'item' } }
    const resolveRef = path => packages.get(path.split('.')[0])
    run({ extract: () => extractResourceFields({ blueprintsRoot, resolveRef, metadata }), packages })
  } finally {
    rmSync(blueprintsRoot, { recursive: true, force: true })
  }
}

describe('public resource field extraction', () => {
  it('uses the referenced class default, preserves authored zero/false, and leaves omitted settings absent', () => fixture(({ extract }) => {
    const { fields, nodes } = extract()
    expect(fields.FieldCode).toMatchObject({
      displayName: 'One Field', primaryNodeId: 'BPRoot_C',
      secondaryPickups: [{ pickup: { codeName: 'Special' }, weight: 12 }, { pickup: { codeName: 'Structure' }, weight: 0 }],
    })
    expect(fields.FieldCode.settings).toEqual({
      spawnPeriodSeconds: 2, maxConcurrentNodes: 0, minSpawnDistanceCm: 400,
      checkTechForSecondaryResource: false, chanceToSpawnSecondaryNormalized: 0.2,
    })
    expect(nodes.BPRoot_C).toEqual({
      objectPath: `${BP}Resources/BPRoot.1`,
      pickup: { codeName: 'First', displayName: 'First material', objectPath: `${BP}ItemPickups/BPPrimary.1` },
      settings: { baseAmount: 19, baseAmountPerGather: 3, chanceForRareResource: 0.125 },
      nextTierNodeIds: ['BPFinal_C'],
    })
    expect(nodes.BPFinal_C).toMatchObject({ settings: { baseAmount: 8, numNextTierResourcesToSpawn: 0 }, nextTierNodeIds: [] })
  }))

  it('indexes only real material pages, keeps both distinct secondary paths, and separates world/unlinked systems', () => fixture(({ extract }) => {
    const { byCode, nodes, outsideCatalog } = extract()
    expect(byCode).toEqual({
      First: { fields: [{ fieldId: 'FieldCode', roles: ['primary'] }], nodeIds: ['BPRoot_C'] },
      Special: { fields: [{ fieldId: 'FieldCode', roles: ['secondaryPickup', 'nextTierCandidate'] }], nodeIds: ['BPFinal_C'] },
    })
    expect(Object.keys(nodes)).toEqual(['BPFinal_C', 'BPRoot_C'])
    expect(outsideCatalog.worldSpawners.BPSpawner_C.nodeId).toBe('BPWorldNode_C')
    expect(outsideCatalog.worldNodes.BPWorldNode_C).toMatchObject({ pickup: { codeName: 'World' }, nextTierNodeIds: ['BPWorldFinal_C'] })
    expect(outsideCatalog.worldNodes.BPWorldFinal_C).not.toHaveProperty('pickup')
    expect(outsideCatalog.unlinkedNodes).toHaveProperty('BPUnlinked_C')
  }))

  it('does not silently reinterpret an unresolved non-null node reference', () => fixture(({ extract, packages }) => {
    packages.get(`${BP}Resources/BPRoot`)[2].Properties.PossibleNextTierResources = [classRef('Resources/BPAbsent')]
    expect(extract).toThrow('Missing Blueprint class or matching CDO')
  }))
})

const exportsRoot = 'game_data/active-exports'
const read = file => JSON.parse(readFileSync(file, 'utf8'))
const activeBuildFile = `${exportsRoot}/game-build.json`
const hasPinnedPublicBuild = existsSync(activeBuildFile) && read(activeBuildFile).steamBuildId === '26986104'
it.runIf(hasPinnedPublicBuild)('extracts the pinned public Steam PAK, including Oil zero settings and distinct Wreckage assets', () => {
  const data = extractResourceFields({
    blueprintsRoot: `${exportsRoot}/${BP}`,
    resolveRef: path => read(`${exportsRoot}/${path.split('.')[0]}.json`),
    metadata: read('parser/data/metadata.json'),
  })
  expect(Object.keys(data.fields)).toEqual(['CoalField', 'ComponentsField', 'OilField', 'SalvageField', 'SulfurField'])
  expect(Object.keys(data.nodes)).toHaveLength(21)
  expect(data.fields.OilField.settings).toMatchObject({ maxConcurrentNodes: 0, resourcesPerReplenishment: 0 })
  expect(data.fields.ComponentsField.settings).not.toHaveProperty('maxConcurrentNodes')
  expect(data.fields.CoalField.settings.chanceToSpawnSecondaryNormalized).toBeGreaterThan(0)
  expect(data.fields.CoalField).not.toHaveProperty('secondaryPickups')
  expect(data.byCode.Copper.fields).toEqual([{ fieldId: 'SalvageField', roles: ['nextTierCandidate'] }])
  expect(data.byCode.RareMetal.fields).toEqual([{ fieldId: 'SalvageField', roles: ['secondaryPickup', 'nextTierCandidate'] }])
  expect(data.byCode.Metal.nodeIds).toHaveLength(3)
  expect(data.byCode.Oil.nodeIds).toEqual(['BPOilResource_C'])
  expect(data.byCode).not.toHaveProperty('Wreckage')
  expect(data.outsideCatalog.worldSpawners.BPWorldResourceSpawner_C.nodeId).toBe('BPRareResource_C')
})
