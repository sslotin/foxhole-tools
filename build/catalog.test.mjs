import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'
import { expect, it } from 'vitest'
import source from '../parser/data/metadata.json' with { type: 'json' }

it('packs the production catalog without changing record order, values or object ownership', async () => {
  const bundle = await build({ logLevel: 'silent', build: {
    write: false, copyPublicDir: false,
    rollupOptions: { input: resolve('src/catalog-metadata.mjs'), preserveEntrySignatures: 'strict' },
  } })
  const { code } = bundle.output.find(file => file.isEntry)
  const original = JSON.stringify(source)
  expect(Buffer.byteLength(code)).toBeLessThan(Buffer.byteLength(original) / 2)
  expect(gzipSync(code).length).toBeLessThan(gzipSync(original).length * 0.75)
  const { default: catalog } = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
  expect(Object.keys(catalog)).toEqual(Object.keys(source))
  const seen = new WeakSet()
  function checkOwnership(value) {
    if (!value || typeof value !== 'object') return
    if (seen.has(value)) throw new Error('Shared object in decoded metadata')
    seen.add(value)
    for (const child of Object.values(value)) checkOwnership(child)
  }
  for (const [id, record] of Object.entries(catalog)) {
    expect(JSON.stringify(record), id).toBe(JSON.stringify(source[id]))
    checkOwnership(record)
  }
})
