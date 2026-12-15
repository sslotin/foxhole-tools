import catalog from '../../parser/data/metadata.json' with { type: 'json' }
import { routingVehicles } from './vehicle-projection.mjs'

// Native Node consumers use the same projection as the Vite loader.
export default routingVehicles(catalog)
