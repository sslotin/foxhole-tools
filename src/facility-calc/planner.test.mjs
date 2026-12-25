import { describe, it, expect } from 'vitest'
import {
  resolvePlan, expandState, evaluate, topoOrder,
  BASIC_RESOURCES, PRODUCED_BEFORE
} from './planner.mjs'
import { recipesFor, defaultPowerRecipe, energyMWh } from './recipes.mjs'

const DEFAULT_IMPORTED = new Set(['Metal', 'Coal', 'Sulfur', 'Components', 'Oil'])

describe('basic resources are terminal while imported (never auto-assigned a recipe unless opted-in)', () => {
  it('no basic resource gets a recipe after expansion', () => {
    const a = expandState([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED)
    // A resource with no recipe in the state (undefined) or explicitly null
    // both mean "not assigned a recipe" (imported / terminal).
    for (const r of BASIC_RESOURCES) {
      expect(a[r] ?? null).toBe(null)
    }
  })
  it('non-basic produced items DO get a recipe', () => {
    const a = expandState([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED)
    expect(a.FlameAmmo).toBeTruthy()
    expect(a.FacilityMaterials1).toBeTruthy()
  })
  it('raw imports are exactly the resources with NO assigned recipe', () => {
    const assigned = expandState([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED)
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED)
    for (const c of Object.keys(plan.raw)) {
      if (c === 'Energy') continue
      expect(assigned[c] ?? null).toBe(null) // unassigned => imported
    }
  })
})

describe('fixed processing order', () => {
  it('encodes the specified before/after constraints', () => {
    expect(PRODUCED_BEFORE).toEqual([
      ['SandbagMaterials', 'FacilityMaterials1'],
      ['BarbedWireMaterials', 'FacilityMaterials1'],
      ['MetalBeamMaterials', 'FacilityMaterials1'],
      ['FacilityOil1', 'FacilityCoal1'],
      ['Concrete', 'Oil'],
      ['Oil', 'Sulfur'],
      ['FacilityCoal1', 'Sulfur'],
      ['Energy', 'Sulfur'],
      ['Coal', 'Sulfur']
    ])
  })
  it('topoOrder respects "produce X before Y" (SandbagMaterials before Cmats)', () => {
    const desired = [{ codeName: 'FacilityMaterials1', qty: 1 }]
    const order = topoOrder({ SandbagMaterials: null, FacilityMaterials1: null }, desired)
    expect(order).toEqual(['SandbagMaterials', 'FacilityMaterials1'])
  })
  it('keeps target, non-basic, basic and cycle priorities as new nodes become ready', () => {
    const needs = (...codes) => ({ inputs: codes.map(codeName => ({ codeName })), outputs: [] })
    const assigned = {
      Oil: null, Z: null, B: needs('A', 'A'), Y: null, A: needs('Y'), Metal: null,
      Cycle2: needs('Cycle1'), Cycle1: needs('Cycle2'),
    }
    const desired = ['Z', 'B', 'A'].map(codeName => ({ codeName, qty: 1 }))
    expect(topoOrder(assigned, desired)).toEqual(['B', 'A', 'Z', 'Y', 'Metal', 'Oil', 'Cycle2', 'Cycle1'])
  })
  it('topoOrder respects Oil before Sulfur and Energy before Sulfur', () => {
    const desired = [{ codeName: 'Sulfur', qty: 10 }, { codeName: 'Oil', qty: 50 }]
    const a = expandState(desired, { Energy: defaultPowerRecipe() }, DEFAULT_IMPORTED)
    const order = topoOrder(a, desired)
    expect(order.indexOf('Oil')).toBeLessThan(order.indexOf('Sulfur'))
    expect(order.indexOf('Energy')).toBeLessThan(order.indexOf('Sulfur'))
  })
})

describe('recipe dependencies take precedence over conflicting produce-before hints', () => {
  it('imports both pinned Oil and the Oil needed to manufacture Sulfur, in either target order', () => {
    const desired = [{ codeName: 'Sulfur', qty: 60 }, { codeName: 'Oil', qty: 50 }]
    const imported = new Set(DEFAULT_IMPORTED)
    imported.delete('Sulfur')
    const plan = resolvePlan(desired, {}, imported)
    const reversed = resolvePlan([...desired].reverse(), {}, imported)

    expect(plan.intermediate.FacilityOil1).toBe(40)
    expect(plan.raw.Oil).toBeCloseTo(50 + 40 * 50 / 30)
    expect(reversed).toEqual(plan)
  })

  it('manufactures the Coal needed for Assembly Materials I when Coal uses the Sulfur Excavator', () => {
    const excavator = recipesFor('Coal').find(r => r.facilityKey === 'FacilityMineResource3' && r.mod === 'Excavator')
    const plan = resolvePlan([{ codeName: 'FacilityMaterials4', qty: 1 }], { Coal: excavator }, DEFAULT_IMPORTED)

    expect(plan.intermediate.FacilityCoal1).toBe(75)
    // Coke needs Coal, which needs Heavy Oil: the Heavy-Oil-before-Coke hint must yield.
    const coal = 75 * 200 / 165
    const heavyOil = coal * 6 / 5
    expect(plan.intermediate.Coal).toBeCloseTo(coal)
    expect(plan.intermediate.FacilityOil1).toBeCloseTo(heavyOil)
    expect(plan.raw.Oil).toBeCloseTo(heavyOil * 50 / 30)
    expect(plan.raw.Coal).toBeUndefined()
  })
})

describe('by-product supply flows forward and reduces later demand', () => {
  it('uses the Sandbags-before-Cmats hint when both select the same Recycler, in either order', () => {
    const recycler = recipesFor('SandbagMaterials')[0]
    const desired = recycler.outputs.map(({ codeName, quantity }) => ({ codeName, qty: quantity }))
    const plan = resolvePlan(desired, { FacilityMaterials1: recycler, SandbagMaterials: recycler }, DEFAULT_IMPORTED)
    expect(plan.processes.map(p => [p.item, p.runs])).toEqual([['SandbagMaterials', 1]])
    expect(plan.byproducts).toEqual({})
    expect(resolvePlan([...desired].reverse(), { SandbagMaterials: recycler, FacilityMaterials1: recycler }, DEFAULT_IMPORTED)).toEqual(plan)
  })

  it('imports the feedback input of a true Coal / Heavy Oil recipe cycle', () => {
    const selected = {
      FacilityOil1: recipesFor('FacilityOil1').find(r => r.mod === 'AdvCoalLiquefier'),
      Coal: recipesFor('Coal').find(r => r.facilityKey === 'FacilityMineResource3' && r.mod === 'Excavator'),
    }
    const plan = resolvePlan([{ codeName: 'Coal', qty: 50 }], selected, DEFAULT_IMPORTED)
    expect(plan.intermediate).toEqual({ FacilityOil1: 60, Water: 100 })
    expect(plan.raw.Coal).toBe(300)
    expect(plan.byproducts).toEqual({ Sulfur: 20, FacilityCoal1: 260 })
  })

  it('Concrete (AdvCoalLiquefier) yields Oil+Sulfur; Oil demand drops to ~0', () => {
    const acl = recipesFor('Concrete').find(r => r.mod === 'AdvCoalLiquefier' && r.outputs.some(o => o.codeName === 'Oil'))
    const plan = resolvePlan([{ codeName: 'Concrete', qty: 1 }, { codeName: 'Oil', qty: 100 }], { Concrete: acl }, DEFAULT_IMPORTED)
    expect(plan.raw['Oil'] ?? 0).toBeLessThan(1) // by-product covered the 100 Oil
    expect(plan.byproducts['Sulfur']).toBeGreaterThan(0) // 15 Sulfur surplus
  })
  it('Energy via SulfuricReactor reduces a Sulfur target when there is power draw', () => {
    const sr = recipesFor('Energy').find(r => r.mod === 'SulfuricReactor')
    const plan = resolvePlan(
      [{ codeName: 'FlameAmmo', qty: 50 }, { codeName: 'Sulfur', qty: 10 }],
      { Energy: sr }, DEFAULT_IMPORTED, { energyImported: false }
    )
    expect(plan.raw['Sulfur']).toBeLessThan(10) // reactor by-product covered some
    expect(plan.processes.some(p => p.item === 'Energy' && p.recipe === sr)).toBe(true)
  })
})

describe('literal Cmats order: SandbagMaterials processed first -> Cmats by-product is surplus', () => {
  it('Recycler producing Cmats yields SandbagMaterials as a byproduct', () => {
    const recycler = recipesFor('FacilityMaterials1').find(r => r.mod === 'Recycler')
    const plan = resolvePlan([{ codeName: 'FacilityMaterials1', qty: 1 }], { FacilityMaterials1: recycler }, DEFAULT_IMPORTED)
    expect(plan.byproducts['SandbagMaterials']).toBeGreaterThan(0)
    expect(plan.raw['Metal']).toBeGreaterThan(0) // Recycler input is imported
  })
})

describe('Energy is an assignable resource (MWh)', () => {
  it('produced mode: power recipe runs, Energy shown as intermediate/process', () => {
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED, { energyImported: false })
    expect(plan.raw['Energy']).toBeUndefined()
    expect(plan.intermediate['Energy']).toBeGreaterThan(0)
    expect(plan.processes.some(p => p.item === 'Energy')).toBe(true)
  })
  it('imported mode: energy deficit shown as an import', () => {
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED, { energyImported: true })
    expect(plan.raw['Energy']).toBeGreaterThan(0)
    expect(plan.intermediate['Energy']).toBeUndefined()
  })
  it('energy demand equals total consumption from power-drawing recipes', () => {
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED, { energyImported: true })
    // FlameAmmo + its chain consume power; the Energy import is the net deficit (MWh).
    expect(plan.raw['Energy']).toBeGreaterThan(0)
  })
it('BUG: produced mode pulls a power recipe\'s fuel inputs into the plan', () => {
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED, { energyImported: false })
    const power = plan.processes.find(p => p.item === 'Energy')
    expect(power).toBeTruthy()
    // Every input of the running power recipe must be resolved (imported,
    // produced, or have its own process) — otherwise the power plant gets
    // "free" fuel. Previously these inputs were dropped because Energy's
    // recipe inputs were never expanded into the assignment state.
    for (const inp of power.recipe.inputs) {
      const resolved = plan.processes.some(p => p.item === inp.codeName)
        || (plan.intermediate[inp.codeName] || 0) > 0
        || (plan.raw[inp.codeName] || 0) > 0
      expect(resolved).toBe(true)
    }
  })
})

describe('multi-output recipes produce every output; byproducts are leftovers', () => {
  it('Recycler produces Cmats (primary) and SandbagMaterials (byproduct)', () => {
    const recycler = recipesFor('FacilityMaterials1').find(r => r.mod === 'Recycler')
    const plan = resolvePlan([{ codeName: 'FacilityMaterials1', qty: 1 }], { FacilityMaterials1: recycler }, DEFAULT_IMPORTED)
    const proc = plan.processes.find(p => p.recipe === recycler)
    expect(proc).toBeTruthy()
    expect(proc.item).toBe('FacilityMaterials1')
    expect(plan.byproducts['SandbagMaterials']).toBeGreaterThan(0)
  })
  it('byproducts only contain unutilized supply', () => {
    const plan = resolvePlan([{ codeName: 'Concrete', qty: 1 }],
      { Concrete: recipesFor('Concrete').find(r => r.mod === 'AdvCoalLiquefier' && r.outputs.some(o => o.codeName === 'Oil')) },
      DEFAULT_IMPORTED)
    // every byproduct key must have positive leftover
    for (const v of Object.values(plan.byproducts)) expect(v).toBeGreaterThan(0)
  })
})

describe('user override enqueues the overridden recipe’s inputs', () => {
  it('assigning the Recycler still pulls in its Metal input', () => {
    const recycler = recipesFor('FacilityMaterials1').find(r => r.mod === 'Recycler')
    const plan = resolvePlan([{ codeName: 'FacilityMaterials1', qty: 1 }], { FacilityMaterials1: recycler }, DEFAULT_IMPORTED)
    expect(plan.raw['Metal']).toBeGreaterThan(0)
  })
})

describe('standard target yields a sane plan', () => {
  it('FlameAmmo x50: intermediates exclude the target, imports have no recipe', () => {
    const assigned = expandState([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED)
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED)
    expect(plan.intermediate['FlameAmmo']).toBeUndefined() // target excluded
    expect(plan.intermediate['FacilityMaterials1']).toBe(50)
    for (const c of Object.keys(plan.raw)) {
      if (c === 'Energy') continue
      expect(assigned[c] ?? null).toBe(null) // imported == unassigned
    }
  })
})

describe('produced energy covers its own fuel chain (no hidden deficit)', () => {
  // The power plant (Sulfuric Reactor) burns Heavy Oil made by the Cracking
  // Unit, a power consumer. The fixed-order pass orders that fuel chain AFTER
  // Energy, so its draw must not be omitted when sizing the reactor.
  function totalConsumed (plan) {
    let c = 0
    for (const p of plan.processes) {
      const e = energyMWh(p.recipe) * p.runs
      if (e < 0) c += -e
    }
    return c
  }
  function reactorProduced (plan) {
    const p = plan.processes.find(x => x.item === 'Energy')
    return p ? energyMWh(p.recipe) * p.runs : 0
  }
  it('discards jobs, imports and surplus from earlier generator-sizing passes', () => {
    const edge = (codeName, quantity = 1) => ({ codeName, quantity })
    const selected = {
      Product: { inputs: [edge('Sulfur')], outputs: [edge('Product')], duration: 5000, powerDelta: -3600 },
      Energy: { inputs: [edge('Fuel')], outputs: [edge('Energy'), edge('Sulfur', 0.75)], duration: 1000, powerDelta: 3600 },
      Fuel: { inputs: [edge('Ore')], outputs: [edge('Fuel')], duration: 5000, powerDelta: -1800 },
      Sulfur: { inputs: [edge('Extra')], outputs: [edge('Sulfur')] },
    }
    const desired = [{ codeName: 'Product', qty: 0.25 }, { codeName: 'Product', qty: 0.75 }]
    const first = evaluate(expandState(desired, selected), desired, DEFAULT_IMPORTED, { energyTarget: 1 })
    expect(first.raw).toEqual({ Ore: 1, Extra: 0.25 })
    expect(first.intermediate.Sulfur).toBe(0.25)

    const plan = resolvePlan(desired, selected, DEFAULT_IMPORTED, { energyImported: false })
    expect(plan.processes.map(p => p.item)).toEqual(['Product', 'Energy', 'Fuel'])
    expect(plan.involved.has('Sulfur')).toBe(true)
    expect(plan.raw).toEqual({ Ore: expect.closeTo(2, 8) })
    expect(plan.intermediate).toEqual({ Energy: expect.closeTo(2, 8), Fuel: expect.closeTo(2, 8) })
    expect(plan.byproducts).toEqual({ Sulfur: expect.closeTo(0.5, 8) })

    // A fuel chain that consumes all generated power still stops after the initial pass + 32 retries.
    selected.Fuel.powerDelta = -3600
    const bounded = resolvePlan(desired, selected, DEFAULT_IMPORTED, { energyImported: false })
    expect(bounded.raw).toEqual({ Ore: 33 })
    expect(bounded.byproducts).toEqual({ Sulfur: 23.75 })
  })
  it.each([false, true])('supplies a pinned generator fuel chain (also targeted: %s)', extraTarget => {
    const fuel = recipesFor('FacilityOil1').find(r => r.mod === 'AdvCoalLiquefier')
    const desired = [{ codeName: 'FlameAmmo', qty: 50 }]
    if (extraTarget) desired.push({ codeName: 'FacilityOil1', qty: 30 })
    const plan = resolvePlan(desired, { FacilityOil1: fuel }, DEFAULT_IMPORTED, { energyImported: false })
    const runs = plan.processes.find(p => p.recipe === fuel).runs
    expect(runs).toBeGreaterThan(0)
    expect(plan.raw.Coal).toBeCloseTo(300 * runs)
    expect(plan.intermediate.Water).toBeCloseTo(100 * runs)
    expect(reactorProduced(plan)).toBeCloseTo(totalConsumed(plan), 9)
  })
  it('single target: reactor output >= total consumption', () => {
    const plan = resolvePlan([{ codeName: 'FlameAmmo', qty: 50 }], {}, DEFAULT_IMPORTED, { energyImported: false })
    expect(reactorProduced(plan)).toBeGreaterThanOrEqual(totalConsumed(plan) - 1e-9)
    expect(reactorProduced(plan) - totalConsumed(plan)).toBeLessThan(1e-6)
  })
  it('multiple targets: reactor output >= total consumption', () => {
    const plan = resolvePlan(
      [{ codeName: 'FlameAmmo', qty: 50 }, { codeName: 'Concrete', qty: 1 }, { codeName: 'Petrol', qty: 200 }],
      {}, DEFAULT_IMPORTED, { energyImported: false })
    expect(reactorProduced(plan)).toBeGreaterThanOrEqual(totalConsumed(plan) - 1e-9)
    expect(reactorProduced(plan) - totalConsumed(plan)).toBeLessThan(1e-6)
  })
})

describe('by-product-covered intermediates do not emit a 0-qty row', () => {
  it('target whose by-product fully covers another target’s intermediate', () => {
    // SandbagMaterials x250 -> Recycler yields 50 Cmats, exactly covering
    // FlameAmmo x50's Cmats need. No intermediate entry should be left at 0.
    const plan = resolvePlan(
      [{ codeName: 'SandbagMaterials', qty: 250 }, { codeName: 'FlameAmmo', qty: 50 }],
      {}, DEFAULT_IMPORTED)
    for (const [k, v] of Object.entries(plan.intermediate)) {
      expect(v).toBeGreaterThan(1e-9)
    }
  })
})