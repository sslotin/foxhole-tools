const finiteFields = (source, mapping) => Object.fromEntries(Object.entries(mapping)
  .filter(([key]) => Number.isFinite(source?.[key]))
  .map(([key, target]) => [target, source[key]]))

const REFINERY_FIELDS = {
  SpeedModifier: 'speedModifier',
  YieldModifier: 'yieldModifier',
  MaxRefinedItemCount: 'maxRefinedItemCount',
  TransferStackSize: 'transferStackSize',
}

function itemCode(ref, { collectProperties, resolveRef }) {
  const path = ref?.ObjectPath
  const className = /^BlueprintGeneratedClass'([^']+)'$/.exec(ref?.ObjectName ?? '')?.[1]
  if (typeof path !== 'string' || !className) return
  const asset = resolveRef(path)
  const defaults = asset?.filter(entry => entry.Name?.startsWith('Default__'))
  if (defaults?.length !== 1 || defaults[0].Type !== className || defaults[0].Name !== `Default__${className}`) return
  const { CodeName } = collectProperties(asset, ['CodeName'])
  if (typeof CodeName === 'string' && CodeName !== '' && CodeName.toLowerCase() !== 'none') return CodeName
}

// Native refinery queues are not facility recipes. These are serialized modifiers, not durations or batch sizes.
export function refineryDetails(data, context) {
  const { RefinableItems } = context.collectProperties(data, ['RefinableItems'])
  if (!Array.isArray(RefinableItems)) return {}
  const refineryQueues = RefinableItems.flatMap(row => {
    const sourceCodeName = itemCode(row?.SourceItemClass, context)
    const outputCodeName = itemCode(row?.RefinedItemClass, context)
    if (!sourceCodeName || !outputCodeName) return []
    return [{ sourceCodeName, outputCodeName, ...finiteFields(row, REFINERY_FIELDS) }]
  })
  return refineryQueues.length ? { refineryQueues } : {}
}
