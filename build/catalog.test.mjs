import { resolve } from 'node:path'
import { gzipSync } from 'node:zlib'
import { build } from 'vite'
import { expect, it } from 'vitest'
import source from '../parser/data/metadata.json' with { type: 'json' }
import { packCatalog } from './catalog.mjs'
import { unpackCatalog } from '../src/catalog-unpack.mjs'

it('packs the production catalog without changing record order, values or object ownership', async () => {
  const bundle = await build({ logLevel: 'silent', build: {
    write: false, copyPublicDir: false,
    rollupOptions: { input: resolve('src/catalog-metadata.mjs'), preserveEntrySignatures: 'strict' },
  } })
  const { code } = bundle.output.find(file => file.isEntry)
  const original = JSON.stringify(source)
  expect(Buffer.byteLength(code)).toBeLessThan(Buffer.byteLength(original) / 4)
  expect(gzipSync(code).length).toBeLessThan(gzipSync(original).length * 0.55)
  const { default: catalog } = await import(/* @vite-ignore */ `data:text/javascript;base64,${Buffer.from(code).toString('base64')}`)
  expect(Object.keys(catalog)).toEqual(Object.keys(source))
  const tables = Object.values(catalog).filter(item => item.destruction).map(item => item.destruction)
  expect(tables.filter(table => Object.getOwnPropertyDescriptor(table,'ammo')?.get).length).toBeGreaterThan(400)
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

it('shares packed columns without assuming the same column order across tables', () => {
  const table = row => ({ destruction:{ ammo:[row] } })
  const input = { a:table({ code:'a', damage:2 }), b:table({ damage:2, code:'a' }) }
  const packed = packCatalog(input)
  const columns = JSON.parse(packed)[2]
  expect(columns).toHaveLength(2)
  expect(columns.every(column => typeof column === 'string')).toBe(true)
  expect(JSON.stringify(unpackCatalog(packed))).toBe(JSON.stringify(input))
})

it('keeps packed rows lazy, independently mutable and replaceable while preserving irregular JSON', () => {
  const cell = { nested:[null,[],{},[0,1,'x']], ['__proto__']:{ data:true } }
  const table = () => ({ destruction:{ health:30, ammo:[{cell}], other:true } })
  const input = { a:table(), b:table(), c:table(), irregular:{ destruction:{ ammo:[{a:1,b:2},{b:2,a:1},null] } } }
  const source = JSON.stringify(input)
  const catalog = unpackCatalog(packCatalog(input))
  expect(JSON.stringify(input)).toBe(source)
  const { a, b, c } = catalog
  expect(JSON.stringify(a)).toBe(JSON.stringify(input.a))
  expect(JSON.stringify(catalog.irregular)).toBe(JSON.stringify(input.irregular))
  expect(Object.getOwnPropertyDescriptor(b.destruction,'ammo').get).toBeTypeOf('function')
  a.destruction.ammo[0].cell.nested[3].push(2)
  expect(a.destruction.ammo[0].cell.nested[3]).toHaveLength(4)
  expect(b.destruction.ammo[0].cell.nested[3]).toHaveLength(3)
  c.destruction.ammo = null
  expect(c.destruction.ammo).toBeNull()
  expect(Object.keys(c.destruction)).toEqual(['health','ammo','other'])
})
