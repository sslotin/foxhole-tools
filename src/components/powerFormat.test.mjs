import { describe, it, expect } from 'vitest'
import { facilityTimingHelp, fmtDuration, fmtMW, formatPower } from './powerFormat.mjs'

describe('fmtMW — up to one decimal, trailing .0 hidden', () => {
  it('hides a trailing .0', () => {
    expect(fmtMW(4)).toBe('4')
    expect(fmtMW(4.0)).toBe('4')
    expect(fmtMW(-4)).toBe('-4')
    expect(fmtMW(2000)).toBe('2000')
  })
  it('keeps one decimal when non-integer', () => {
    expect(fmtMW(0.8)).toBe('0.8')
    expect(fmtMW(-0.8)).toBe('-0.8')
    expect(fmtMW(2.5)).toBe('2.5')
  })
  it('rounds float dust to 1 dp', () => {
    expect(fmtMW(0.80000001)).toBe('0.8')
    expect(fmtMW(1.949)).toBe('1.9')
  })
})

it('reports actual batch energy for mixed loads and rated generation', () => {
  const row = { facilityKey: 'Factory', timeActive: 7200, secondsByKw: new Map([[-2000, 3600], [-3000, 3600]]) }
  expect(facilityTimingHelp(row)).toBe('this building needs to consume 5MWh of energy to complete the batch (2MW for 1h at 5/5 orders + 3MW for 1h at 5/5 orders)')
  expect(facilityTimingHelp({ ...row, productionKw: 5000, secondsByKw: new Map([[5000, 7200]]) })).toBe('this building needs to generate 10MWh of energy to complete the batch (5MW for 2h)')
})

describe('fmtDuration', () => {
  it.each([[0, ''], [0.001, '<0.01s'], [0.4, '0.4s'], [5, '5s'], [59, '59s'], [60, '1m'], [90, '1.5m'], [3599, '59.98m'], [3600, '1h'], [5400, '1.5h']])('%s seconds → %s', (seconds, expected) => {
    expect(fmtDuration(seconds)).toBe(expected)
  })
})

describe('formatPower — <mag>MW × <duration> (+ (/5) for multi-order), no sign', () => {
  const producer = { powerDelta: 2000, duration: 900 }
  const consumer = { facilityKey: 'FacilityRefinery', powerDelta: -4000, duration: 900 }
  const pad = { facilityKey: 'FacilityVehicleFactory1', powerDelta: -4000, duration: 900 }

  it('power producer: raw/1000 MW, no (/5) (sign shown via color, not text)', () => {
    expect(formatPower(producer)).toBe('2MW × 15m')
  })
  it('multi-order consumer: magnitude MW with (/5), no sign', () => {
    expect(formatPower(consumer)).toBe('4MW × 15m (/5)')
  })
  it('assembly pad consumer: magnitude MW, no (/5), no sign', () => {
    expect(formatPower(pad)).toBe('4MW × 15m')
  })
})