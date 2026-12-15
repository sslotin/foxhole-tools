import { readdirSync } from 'node:fs'
import { join } from 'node:path'

const BP = 'War/Content/Blueprints/'
const FIELD_SETTINGS = {
  SpawnPeriod: 'spawnPeriodSeconds',
  MaxConcurrentNodes: 'maxConcurrentNodes',
  MinSpawnDistance: 'minSpawnDistanceCm',
  MaxSpawnDistance: 'maxSpawnDistanceCm',
  ResourcesPerReplenishment: 'resourcesPerReplenishment',
  TimeToReplenish: 'timeToReplenishSeconds',
  bCheckTechForSecondaryResource: 'checkTechForSecondaryResource',
  ChanceToSpawnSecondaryNormalized: 'chanceToSpawnSecondaryNormalized',
}
const NODE_SETTINGS = {
  BaseAmount: 'baseAmount',
  BaseAmountPerGather: 'baseAmountPerGather',
  BonusAmountOnFinalGather: 'bonusAmountOnFinalGather',
  ResourceLevel: 'resourceLevel',
  ChanceForRareResource: 'chanceForRareResource',
  NumNextTierResourcesToSpawn: 'numNextTierResourcesToSpawn',
  GatherXP: 'gatherXp',
}
const objectName = ref => ref?.ObjectName?.match(/^[^']+'([^']+)'$/)?.[1]
const isCode = value => typeof value === 'string' && value !== '' && value !== 'None'
const text = value => value?.SourceString ?? value?.LocalizedString
const sortedObject = map => Object.fromEntries([...map.keys()].sort().map(key => [key, map.get(key)]))

function settings(props, keys) {
  return Object.fromEntries(Object.entries(keys).flatMap(([raw, key]) => {
    const value = props[raw]
    return (raw.startsWith('b') ? typeof value === 'boolean' : Number.isFinite(value)) ? [[key, value]] : []
  }))
}

/** Cooked PAK settings only; absent overrides are not native defaults and no actual yield is modeled. */
export function extractResourceFields({ blueprintsRoot, resolveRef, metadata }) {
  const classes = new Map()
  function readClass(packagePath, className) {
    const key = `${packagePath}.${className}`
    if (classes.has(key)) return classes.get(key)
    const data = resolveRef(`${packagePath}.0`)
    const index = data?.findIndex(e => e?.Type === 'BlueprintGeneratedClass' && e.Name === className)
    const cdo = data?.find(e => e?.Name === `Default__${className}` && e.Type === className)
    if (!(index >= 0) || !cdo) throw Error(`Missing Blueprint class or matching CDO: ${key}`)
    const result = { id: className, objectPath: `${packagePath}.${index}`, props: cdo.Properties ?? {}, parent: data[index].SuperStruct }
    classes.set(key, result)
    return result
  }
  function readRef(ref) {
    const name = objectName(ref)
    if (!name || !ref?.ObjectPath?.startsWith(BP)) throw Error(`Invalid resource Blueprint reference: ${JSON.stringify(ref)}`)
    return readClass(ref.ObjectPath.split('.')[0], name)
  }
  function lineage(asset, visited = new Set()) {
    if (visited.has(asset.objectPath)) throw Error(`Cyclic Blueprint inheritance: ${asset.objectPath}`)
    visited.add(asset.objectPath)
    const parent = asset.parent
    if (!parent || parent.ObjectPath?.startsWith('/Script/')) {
      return { native: parent?.ObjectPath === '/Script/War' ? objectName(parent) : undefined, props: asset.props }
    }
    const inherited = lineage(readRef(parent), visited)
    return { native: inherited.native, props: { ...inherited.props, ...asset.props } }
  }
  function pickupOf(ref) {
    const asset = readRef(ref)
    const { props } = lineage(asset)
    if (!isCode(props.CodeName)) throw Error(`Missing pickup CodeName: ${asset.objectPath}`)
    return { objectPath: asset.objectPath, codeName: props.CodeName, displayName: text(props.DisplayName) ?? props.CodeName }
  }
  const fieldAssets = new Map(), nodeAssets = new Map(), worldAssets = new Map(), spawnerAssets = new Map()
  const assetsByType = { ResourceField: fieldAssets, Resource: nodeAssets, WorldResource: worldAssets, WorldResourceSpawner: spawnerAssets }
  for (const file of readdirSync(join(blueprintsRoot, 'Resources'), { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith('.json')) continue
    const packagePath = `${BP}Resources/${file.name.slice(0, -5)}`
    for (const entry of resolveRef(`${packagePath}.0`) ?? []) {
      if (entry?.Type !== 'BlueprintGeneratedClass') continue
      const asset = readClass(packagePath, entry.Name)
      const { native, props } = lineage(asset)
      const assets = assetsByType[native]
      if (!assets) continue
      if (assets.has(asset.id)) throw Error(`Duplicate resource class: ${asset.id}`)
      assets.set(asset.id, { ...asset, props })
    }
  }
  function nodeIdOf(ref, assets) {
    const asset = readRef(ref)
    if (assets.get(asset.id)?.objectPath !== asset.objectPath) throw Error(`Unexpected resource node: ${asset.objectPath}`)
    return asset.id
  }
  function nodesFrom(assets) {
    return new Map([...assets].map(([id, { objectPath, props }]) => [id, {
      objectPath,
      ...(props.ResourcePickupClass ? { pickup: pickupOf(props.ResourcePickupClass) } : {}),
      settings: settings(props, NODE_SETTINGS),
      ...(Array.isArray(props.PossibleNextTierResources) ? {
        nextTierNodeIds: props.PossibleNextTierResources.filter(ref => ref != null).map(ref => nodeIdOf(ref, assets)),
      } : {}),
    }]))
  }
  const nodes = nodesFrom(nodeAssets)
  const worldNodes = nodesFrom(worldAssets)
  const fields = new Map()
  const byCode = new Map()
  const reachable = new Set()
  function itemIndex(codeName) {
    if (!codeName || !Object.hasOwn(metadata, codeName) || metadata[codeName].itemType !== 'item') return undefined
    if (!byCode.has(codeName)) byCode.set(codeName, { fields: new Map(), nodeIds: new Set() })
    return byCode.get(codeName)
  }
  function fieldRole(codeName, fieldId, role) {
    const index = itemIndex(codeName)
    if (!index) return
    if (!index.fields.has(fieldId)) index.fields.set(fieldId, new Set())
    index.fields.get(fieldId).add(role)
  }
  for (const { objectPath, props } of fieldAssets.values()) {
    const id = props.CodeName
    if (!isCode(id) || fields.has(id)) throw Error(`Missing or duplicate resource field CodeName: ${objectPath}`)
    const primaryNodeId = nodeIdOf(props.ResourceClass, nodeAssets)
    const primaryCodeName = nodes.get(primaryNodeId).pickup?.codeName
    const secondaryPickups = props.SecondaryResourceWeights?.map(({ ResourcePickupType, Weight }) => ({
      pickup: pickupOf(ResourcePickupType),
      ...(Number.isFinite(Weight) ? { weight: Weight } : {}),
    }))
    fields.set(id, {
      objectPath,
      displayName: text(props.DisplayName) ?? id,
      primaryNodeId,
      settings: settings(props, FIELD_SETTINGS),
      ...(secondaryPickups ? { secondaryPickups } : {}),
    })
    fieldRole(primaryCodeName, id, 'primary')
    for (const { pickup } of secondaryPickups ?? []) fieldRole(pickup.codeName, id, 'secondaryPickup')
    const visited = new Set()
    function walk(nodeId) {
      if (visited.has(nodeId)) return
      visited.add(nodeId)
      reachable.add(nodeId)
      const node = nodes.get(nodeId)
      const codeName = node.pickup?.codeName
      itemIndex(codeName)?.nodeIds.add(nodeId)
      if (codeName !== primaryCodeName) fieldRole(codeName, id, 'nextTierCandidate')
      for (const next of node.nextTierNodeIds ?? []) walk(next)
    }
    walk(primaryNodeId)
  }
  const fieldNodes = new Map([...nodes].filter(([id]) => reachable.has(id)))
  const unlinkedNodes = new Map([...nodes].filter(([id]) => !reachable.has(id)))
  return {
    fields: sortedObject(fields),
    nodes: sortedObject(fieldNodes),
    byCode: sortedObject(new Map([...byCode].map(([code, index]) => [code, {
      fields: [...index.fields].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([fieldId, roles]) => ({ fieldId, roles: [...roles] })),
      nodeIds: [...index.nodeIds].sort(),
    }]))),
    outsideCatalog: {
      worldSpawners: sortedObject(new Map([...spawnerAssets].map(([id, { objectPath, props }]) => [id, {
        objectPath,
        nodeId: nodeIdOf(props.ResourceClass, worldAssets),
      }]))),
      worldNodes: sortedObject(worldNodes),
      unlinkedNodes: sortedObject(unlinkedNodes),
    },
  }
}
