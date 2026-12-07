import { describe, expect, it } from 'vitest'
import { refineryDetails } from './refinery-details.mjs'

const classRef = (packageName, className = `${packageName}_C`) => ({
  ObjectPath: `War/Content/${packageName}.0`, ObjectName: `BlueprintGeneratedClass'${className}'`,
})
const pkg = (name, props, parent) => [
  { Name: `${name}_C`, Type: 'BlueprintGeneratedClass', SuperStruct: parent && classRef(parent) },
  { Name: `Default__${name}_C`, Type: `${name}_C`, Properties: props },
]
const context = makeContext({ Source: pkg('Source', {}, 'Base'), Base: pkg('Base', { CodeName: 'ItemIn' }),
  Result: pkg('Result', { CodeName: 'ItemOut' }), Other: pkg('Other', { CodeName: 'OtherItem' }),
  Empty: pkg('Empty', { CodeName: 'None' }) })
const refinery = rows => pkg('Refinery', { RefinableItems: rows })
function makeContext(packages) {
  const resolveRef = path => packages[path.split('/').at(-1).split('.')[0]]
  function collectProperties(data, keys) {
    const [cls, cdo] = data
    const parent = cls.SuperStruct && resolveRef(cls.SuperStruct.ObjectPath)
    const result = parent ? collectProperties(parent, keys) : {}
    for (const key of keys) if (Object.hasOwn(cdo.Properties, key)) result[key] = cdo.Properties[key]
    return result
  }
  return { collectProperties, resolveRef }
}

describe('refineryDetails', () => {
  it('resolves actual and inherited pickup code names and preserves raw modifiers', () => {
    const data = refinery([
      { SourceItemClass: classRef('Source'), RefinedItemClass: classRef('Result'),
        SpeedModifier: 250, YieldModifier: 0.166667, MaxRefinedItemCount: 12500, TransferStackSize: 20 },
      { SourceItemClass: classRef('Other'), RefinedItemClass: classRef('Result'), SpeedModifier: 0, YieldModifier: '0.5' },
    ])
    expect(refineryDetails(data, context)).toEqual({ refineryQueues: [
      { sourceCodeName: 'ItemIn', outputCodeName: 'ItemOut', speedModifier: 250,
        yieldModifier: 0.166667, maxRefinedItemCount: 12500, transferStackSize: 20 },
      { sourceCodeName: 'OtherItem', outputCodeName: 'ItemOut', speedModifier: 0 },
    ] })
  })

  it('omits missing data, dangling references, and a mismatched class in a resolved package', () => {
    const RefinedItemClass = classRef('Result')
    const data = refinery([null,
      { SourceItemClass: classRef('Unexported'), RefinedItemClass },
      { SourceItemClass: classRef('Empty'), RefinedItemClass },
      { SourceItemClass: classRef('Source', 'Other_C'), RefinedItemClass },
      { SourceItemClass: { ObjectPath: classRef('Source').ObjectPath }, RefinedItemClass },
    ])
    expect(refineryDetails(refinery(undefined), context)).toEqual({})
    expect(refineryDetails(data, context)).toEqual({})
  })
})
