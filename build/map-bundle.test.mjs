import { expect, it } from 'vitest'
import { build } from 'vite'
import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { routingVehicles } from '../src/war-map/vehicle-projection.mjs'
import { vehicleOptions } from '../src/war-map/routing-profiles.mjs'
import catalog from '../parser/data/metadata.json' with { type: 'json' }

// The main bundle also reaches routing via the fallback and the standalone
// map. Importing the catalog on either path used to download it on page load.
async function buildEntry(name, bytes, compressed) {
  const [bundle] = await build({ logLevel:'silent', build:{ write:false, copyPublicDir:false,
    lib:{ entry:resolve(`src/war-map/${name}.mjs`), formats:['es'] } } })
  const entry = bundle.output.find(file => file.isEntry)
  expect(Object.keys(entry.modules).some(path => path.endsWith('/metadata.json'))).toBe(false)
  expect(Buffer.byteLength(entry.code)).toBeLessThan(bytes)
  expect(gzipSync(entry.code).length).toBeLessThan(compressed)
  return import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(entry.code).toString('base64')}`)
}

it('builds the same small native vehicle data for the main map as for worker routing', async () => {
  const built = await buildEntry('routing-vehicles', 16_384, 5_120)
  expect(built.default).toEqual(routingVehicles(catalog))
})

it('keeps the complete routing roster independent of the catalog at runtime', async () => {
  const built = await buildEntry('routing-profiles', 24_576, 8_192)
  for (const mode of ['land', 'water']) {
    expect(built.vehicleOptions(undefined, mode)).toEqual(vehicleOptions(undefined, mode))
  }
})
