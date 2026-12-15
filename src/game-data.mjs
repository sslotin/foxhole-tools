import definitions from '../parser/data/definitions.json' with { type: 'json' }
export const { mpfPacks, factoryOperations, facilityStandaloneMods } = definitions
export { default as metadata } from './catalog-metadata.mjs'
export { default as recipes } from '../parser/data/recipes.json' with { type: 'json' }
export { default as damageModel } from '../parser/data/damage-payloads.json' with { type: 'json' }
