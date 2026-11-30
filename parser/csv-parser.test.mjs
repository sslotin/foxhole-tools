import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseCSV } from './csv-parser.js'
import current from './data/positions-current.json' with { type: 'json' }

const csv = (blocks, index) => {
  let i = 0
  return ['hex - site - type - name,2026', ...blocks.map(n => Array.from({ length: n }, () => `предмет,${++i === index ? 7 : 0}`).join('\r\n'))].join('\r\n\r\n')
}

describe('current public CSV layout', () => {
  it('parses a localized base by position, not name', () => {
    const report = parseCSV(csv([231], 87))
    expect(report.isStockpile).toBe(false)
    expect(report.items.BattleTankAAAmmo.count).toBe(7)
  })
  it.each([{ blocks: [210, 108, 80, 31, 15] }, { blocks: [444] }])(
    'counts depot rows across CRLF with blocks $blocks', ({ blocks }) => {
      const report = parseCSV(csv(blocks, 287))
      expect(report.isStockpile).toBe(true)
      expect(report.items['Motorcycle2IntelC-crated'].count).toBe(7)
    })
  it.each([221, 425, 230, 443, 445])('rejects unsupported full or compact exports with %i rows', rows => {
    expect(() => parseCSV(csv([rows], 1))).toThrow(/Export Empty Stockpile Entries/)
  })
  it('rejects different depot section lengths even if the total matches', () => {
    expect(() => parseCSV(csv([210, 109, 79, 31, 15], 1))).toThrow(/sections/)
  })
  it.each(['base', 'stockpile'])('keeps the historical U66 %s order as a subsequence in each section', kind => {
    const [baseLen, ...depotLens] = Object.values(current.sectionLengths)
    const codes = kind === 'base' ? current.inventory : current.stockpile
    const lengths = kind === 'base' ? [baseLen] : depotLens
    const raw = readFileSync(new URL(`./examples/u66_${kind}.csv`, import.meta.url), 'utf8')
    const sections = raw.trim().split(/\r?\n/).slice(1).join('\n').trim().split(/\n\s*\n/)
    const meta = JSON.parse(readFileSync(new URL('./data/metadata.json', import.meta.url), 'utf8'))
    expect(sections).toHaveLength(lengths.length)
    let offset = 0
    for (const [s, block] of sections.entries()) {
      const current = codes.slice(offset, offset += lengths[s]).map(code => meta[code].displayName)
      let i = -1
      for (const line of block.split('\n')) {
        const label = line.slice(0, line.lastIndexOf(',')).replace(/^"(.*)"$/, '$1').replace(/ \(Crate\)$/, '')
        i = current.indexOf(label, i + 1)
        expect(i, label).toBeGreaterThanOrEqual(0)
      }
    }
    expect(offset).toBe(codes.length)
  })
})
