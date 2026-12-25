import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseCSV } from './csv-parser.js'
import current from './data/positions-current.json' with { type: 'json' }

const csv = (blocks, index) => {
  let i = 0
  return ['hex - site - type - name,2026', ...blocks.map(n => Array.from({ length: n }, () => `предмет,${++i === index ? 7 : 0}`).join('\r\n'))].join('\r\n\r\n')
}

describe('current public CSV layout', () => {
  it.each([['base', 'Town Base', 231], ['stockpile', 'Seaport', 460]])(
    'matches every label, unit and count in the U68 %s capture', (kind, stockpileType, size) => {
      const raw = readFileSync(new URL(`./examples/u68_${kind}.csv`, import.meta.url), 'utf8')
      const report = parseCSV(raw)
      expect(report).toMatchObject({ hex: 'Kalokai', subhex: 'Baccae Ridge', stockpileName: 'Public', stockpileType, isStockpile: kind !== 'base' })
      const meta = JSON.parse(readFileSync(new URL('./data/metadata.json', import.meta.url), 'utf8'))
      const rows = Object.entries(report.items).map(([key, { count }]) => {
        const name = meta[key.replace(/-crated$/, '')].displayName
        return `${name}${key.endsWith('-crated') ? ' (Crate)' : ''},${count}`
      })
      expect(rows).toHaveLength(size)
      expect(rows).toEqual(raw.trim().split(/\r?\n/).slice(1).filter(Boolean))
    })
  it.each(['base','stockpile'])('rejects reordered U68 %s rows even when the section sizes match', kind => {
    const rows = readFileSync(new URL(`./examples/u68_${kind}.csv`, import.meta.url), 'utf8').trim().split(/\r?\n/)
    const first = rows.findIndex((line, i) => i > 0 && line.trim())
    ;[rows[first], rows[first + 1]] = [rows[first + 1], rows[first]]
    expect(() => parseCSV(rows.join('\n'))).toThrow(/Unexpected item order at row 1/)
  })
  it.each(['base', 'stockpile'])('accepts a fully quoted %s export without weakening the order check', kind => {
    const raw = readFileSync(new URL(`./examples/u68_${kind}.csv`, import.meta.url), 'utf8')
    const rows = raw.trim().split(/\r?\n/).map(line => line && line.split(',').map(s => `"${s.replaceAll('"', '""')}"`).join(','))
    expect(parseCSV(rows.join('\r\n'))).toEqual(parseCSV(raw))
    ;[rows[1], rows[2]] = [rows[2], rows[1]]
    expect(() => parseCSV(rows.join('\n'))).toThrow(/Unexpected item order at row 1/)
  })
  it('parses a localized base by position, not name', () => {
    const report = parseCSV(csv([231], 87))
    expect(report.isStockpile).toBe(false)
    expect(report.items.BattleTankAAAmmo.count).toBe(7)
  })
  it.each([{ blocks: [210, 108, 80, 31, 15] }, { blocks: [444] }])(
    'counts depot rows across CRLF with blocks $blocks', ({ blocks }) => {
      const report = parseCSV(csv(blocks, 287))
      expect(report.isStockpile).toBe(true)
      expect(report.items.Motorcycle2IntelC.count).toBe(7)
    })
  it('keeps loose and crated seaport vehicles separate even without names or separators', () => {
    const { items } = parseCSV(csv([460], 210 + current.seaportVehicles.indexOf('Crane') + 1))
    expect(items.Crane.count).toBe(7)
    expect(items['Crane-crated'].count).toBe(0)
  })
  it('does not silently read a shortened English seaport as a land depot', () => {
    expect(() => parseCSV(csv([444], 1).replace(' - type - ', ' - Seaport - '))).toThrow(/Export Empty/)
  })
  it('checks English rows across stockpile layouts even with a translated header', () => {
    const raw = readFileSync(new URL('./examples/u68_stockpile.csv', import.meta.url), 'utf8')
    const rows = raw.replace('Seaport', 'Морской порт').replace('Dunne Caravaner 2f,0', 'Dunne Caravaner 2f,7').trim().split(/\r?\n/)
    const start = rows.indexOf('') + 1
    const vehicles = rows.splice(start, current.seaportVehicles.length)
    const shortened = [...rows.slice(0, start), ...vehicles.slice(16), ...rows.slice(start)]
    expect(() => parseCSV(shortened.join('\n'))).toThrow(/Unexpected item order at row 211/)
    expect(() => parseCSV(shortened.filter(Boolean).join('\n'))).toThrow(/Unexpected item order/)

    const land = vehicles.filter((_, i) => current.stockpile.includes(current.seaportVehicles[i]))
    rows.splice(start, 0, ...land)
    const depot = parseCSV(rows.join('\n'))
    expect(depot.items.AmbulanceC.count).toBe(0)
    expect(depot.items[current.seaportVehicles[16]].count).toBe(7)
  })
  it.each(['"“Dusk” ce.III",7,2', '"имя, ""A""" , "7", "2"'])('rejects extra fields after a quoted label: %s', row => {
    const raw = readFileSync(new URL('./examples/u68_base.csv', import.meta.url), 'utf8')
    expect(() => parseCSV(raw.replace('“Dusk” ce.III,0', row))).toThrow(/Invalid quantity at item row 1/)
  })
  it.each(['имя, 7,2', '"имя, ""A""","2"'])('keeps mixed translations and comma labels positional: %s', row => {
    const raw = csv([231], 1).replace('предмет,7', row).replace('предмет,0', '“Dusk” ce.III,5')
    const { items } = parseCSV(raw)
    expect(items[current.inventory[0]].count).toBe(2)
    expect(items[current.inventory[1]].count).toBe(5)
  })
  it.each([221, 425, 230, 443, 445, 459, 461])('rejects unsupported full or compact exports with %i rows', rows => {
    expect(() => parseCSV(csv([rows], 1))).toThrow(/Export Empty Stockpile Entries/)
  })
  it.each(['', 'abc', '7abc', '-7', '1.2', '"-7"', '"7', '7"', '"1,2"', '999999999999999999999'])('rejects incomplete or invalid counts (%s) even with the right row count', bad => {
    expect(() => parseCSV(csv([231], 1).replace('предмет,7', `предмет,${bad}`))).toThrow(/Invalid quantity/)
  })
  it('ignores repeated whitespace separators without counting the header as a section', () => {
    const raw = csv([210, 108, 80, 31, 15], 287)
    const spaced = raw.replaceAll('\r\n\r\n', '\n \t\n\r\n\n')
    expect(parseCSV(`\n${spaced}\n\n`)).toEqual(parseCSV(raw))
    expect(() => parseCSV(spaced.replace('предмет,0', 'предмет,0\n  \n'))).toThrow(/sections/)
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
