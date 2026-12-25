// Facility Cost Calculator — planner (assignment-state algorithm).
//
// Planning model:
//   * The STATE is a map codeName -> recipe (or null). null means the resource
//     is IMPORTED (no recipe assigned). Targets begin imported; the planner
//     expands them by assigning a recipe to every non-basic, non-imported
//     resource that is reachable from the desired targets.
//   * Basic resources stay imported by default; players can override them.
//   * Evaluation runs in a FIXED ORDER (topological, respecting recipe edges
//     and non-conflicting PRODUCED_BEFORE hints). A recipe's
//     by-products are added to a supply pool that reduces the demand of
//     resources processed LATER, so "produce X before Y" can drive Y's runs
//     to zero. Leftover supply is reported as byproducts.
//   * Energy is a normal assignable resource (codeName 'Energy'), measured in
//     MWh. Its demand = total power consumption from other recipes; assigning a
//     power recipe produces it (and any item by-products, e.g. Sulfur).
//
// Public entry: resolvePlan(desired, selectedRecipes, imported, opts) — keeps
// the historical signature so the UI/tests need minimal changes.

import {
  defaultRecipe, defaultPowerRecipe, energyMWh, effectiveDuration
} from './recipes.mjs'

// Terminal resources: when IMPORTED they are never auto-assigned a recipe
// (they stay imported). They are: salvage(Metal), coal, components, sulfur,
// oil, energy. This is the "initial algorithm pass" stop condition — basics are
// imported by default, so the expansion halts at them. But a basic is only
// terminal while it is imported: if the user opts out of importing one (removes
// it from the imported set) or explicitly assigns it a recipe, the planner
// manufactures it with its default recipe, letting the user "break down" a
// basic and explore further. So the terminal check below keys off `imported`,
// not BASIC_RESOURCES directly.
// salvage -> Metal, Coke -> FacilityCoal1, Heavy oil -> FacilityOil1,
// Cmats -> FacilityMaterials1 (see PRODUCED_BEFORE for the rest).
export const BASIC_RESOURCES = new Set([
  'Metal', 'Coal', 'Sulfur', 'Components', 'Oil', 'Energy'
])

// Order hints: process `before` BEFORE `after` so that `before`'s
// by-products reduce `after`'s demand. Resource names mapped to codeNames.
//   SandbagMaterials/BarbedWireMaterials/MetalBeamMaterials before Cmats
//   Heavy oil (FacilityOil1) before Coke (FacilityCoal1)
//   Concrete before Oil
//   Oil before Sulfur
//   Coke (FacilityCoal1) before Sulfur
//   Energy before Sulfur
//   Coal before Sulfur
export const PRODUCED_BEFORE = [
  ['SandbagMaterials', 'FacilityMaterials1'],
  ['BarbedWireMaterials', 'FacilityMaterials1'],
  ['MetalBeamMaterials', 'FacilityMaterials1'],
  ['FacilityOil1', 'FacilityCoal1'],
  ['Concrete', 'Oil'],
  ['Oil', 'Sulfur'],
  ['FacilityCoal1', 'Sulfur'],
  ['Energy', 'Sulfur'],
  ['Coal', 'Sulfur']
]

const EPS = 1e-9

// Expand the desired targets into a full assignment state.
//   selectedRecipes: { codeName -> recipe | null }  (null = forced import)
//   imported: Set of codeNames the user forces to be imported
// Returns { codeName -> recipe | null }.
export function expandState (desired, selectedRecipes = {}, imported = new Set()) {
  const assigned = {}
  // Set iteration visits appended inputs in order, just once even in a cycle.
  // Only reachable pins affect ordering. The editor remembers other choices
  // for removed targets, but they are not part of this plan or its share.
  const queue = new Set(desired.map(d => d.codeName))
  if (selectedRecipes.Energy !== undefined) queue.add('Energy')
  for (const code of queue) {
    const override = selectedRecipes[code]
    const recipe = override !== undefined ? override : imported.has(code) ? null : defaultRecipe(code)
    assigned[code] = recipe
    if (!recipe) continue
    for (const input of recipe.inputs) queue.add(input.codeName)
  }
  return assigned
}

// Deterministic topological order over the resources present in `assigned`
// plus the targets. Edges:
//   * for each assigned recipe:  resource -> each INPUT   (consumer before input)
//   * then producer -> byproduct and PRODUCED_BEFORE hints, unless cyclic.
// Priority: targets first, then non-basic, then basic; ties broken by name.
export function topoOrder (assigned, desired) {
  const targetSet = new Set(desired.map(d => d.codeName))
  const nodes = new Set([...Object.keys(assigned), ...targetSet])
  const edges = new Map() // a -> Set(b): a must come before b
  const link = (a, b) => {
    if (a === b || !nodes.has(a) || !nodes.has(b)) return
    if (!edges.has(a)) edges.set(a, new Set())
    edges.get(a).add(b)
  }
  const byproductEdges = []
  for (const [R, rec] of Object.entries(assigned)) {
    if (!rec) continue
    for (const i of rec.inputs) link(R, i.codeName) // process R before its input
    for (const o of rec.outputs) {
      if (o.codeName !== R && nodes.has(o.codeName)) byproductEdges.push([R, o.codeName])
    }
  }

  const hasPath = (from, to) => {
    const pending = [from]
    const seen = new Set()
    while (pending.length) {
      const n = pending.pop()
      if (n === to) return true
      if (seen.has(n)) continue
      seen.add(n)
      for (const next of edges.get(n) ?? []) pending.push(next)
    }
    return false
  }
  // Even actual by-product reuse must yield to input dependencies. Prefer
  // actual output edges over generic hints, using the hints to break ties
  // between reciprocal producers, then code name rather than click order.
  const prefer = (a, b) => {
    if (nodes.has(a) && nodes.has(b) && !edges.get(a)?.has(b) && !hasPath(b, a)) link(a, b)
  }
  for (const [a, b] of PRODUCED_BEFORE) {
    if (assigned[a]?.outputs.some(o => o.codeName === b)) prefer(a, b)
  }
  byproductEdges.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  for (const [a, b] of byproductEdges) prefer(a, b)
  for (const [a, b] of PRODUCED_BEFORE) prefer(a, b)

  const indeg = new Map()
  for (const n of nodes) indeg.set(n, 0)
  for (const destinations of edges.values()) {
    for (const b of destinations) indeg.set(b, indeg.get(b) + 1)
  }

  // Keep the next job at the end instead of sorting the entire ready set
  // after every job. A newly unblocked target can outrank earlier entries.
  const priority = n => targetSet.has(n) ? 0 : BASIC_RESOURCES.has(n) ? 2 : 1
  const ready = []
  function enqueue (code) {
    const rank = priority(code)
    let lo = 0, hi = ready.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      const other = ready[mid]
      const diff = rank - priority(other)
      if (diff < 0 || (diff === 0 && code < other)) lo = mid + 1
      else hi = mid
    }
    ready.splice(lo, 0, code)
  }
  for (const n of nodes) if (indeg.get(n) === 0) enqueue(n)
  const order = []
  while (ready.length) {
    const next = ready.pop()
    order.push(next)
    for (const b of (edges.get(next) || [])) {
      indeg.set(b, indeg.get(b) - 1)
      if (indeg.get(b) === 0) enqueue(b)
    }
  }
  // Preserve insertion order for nodes blocked by recipe cycles.
  for (const n of nodes) if (indeg.get(n) > 0) order.push(n)
  return order
}

// One fixed-order pass. Only the graph is reusable: each generator size can
// change which jobs are fully covered by by-products. Reset all quantities.
function runPass (steps, targets, energyTarget) {
  const demand = { ...targets }
  if (energyTarget) demand.Energy = energyTarget
  const supply = {}
  let consumed = 0
  let generatorRuns = 0

  for (const step of steps) {
    const { item, recipe, output } = step
    const gross = demand[item] || 0
    const have = supply[item] || 0
    const take = Math.min(have, gross)
    const remaining = have - take
    if (remaining > EPS) supply[item] = remaining
    else if (Object.hasOwn(supply, item)) delete supply[item]
    const unmet = gross - take
    step.need = unmet > EPS ? unmet : 0
    step.runs = 0
    // Clear only what this step supplies. A real input cycle (or a power
    // consumer after Energy) can still add demand once this step has run.
    if (gross) demand[item] = output ? 0 : step.need
    if (!output || !step.need) continue

    const runs = step.need / output.quantity
    step.runs = runs
    if (item === 'Energy') generatorRuns = runs
    const energy = step.energy * runs
    if (energy < 0) {
      consumed -= energy
      if (!energyTarget) demand.Energy = (demand.Energy || 0) - energy
    }
    for (const o of recipe.outputs) {
      if (o.codeName !== item) supply[o.codeName] = (supply[o.codeName] || 0) + runs * o.quantity
    }
    for (const i of recipe.inputs) {
      demand[i.codeName] = (demand[i.codeName] || 0) + runs * i.quantity
    }
  }
  return { demand, supply, consumed, generatorRuns }
}

function solve (assigned, desired, { energyTarget, sizeGenerator }) {
  // Graph, recipe choices and target quantities stay fixed throughout sizing.
  // Keep the scratch amounts local to this solve, never on a shared recipe.
  const targets = {}
  for (const { codeName, qty } of desired) targets[codeName] = (targets[codeName] || 0) + qty
  const steps = topoOrder(assigned, desired).map(item => {
    const recipe = assigned[item]
    const output = recipe?.outputs.find(o => o.codeName === item)
    return { item, recipe, output, energy: output ? energyMWh(recipe) : 0, need: 0, runs: 0 }
  })

  let pass = runPass(steps, targets, energyTarget)
  if (sizeGenerator) {
    // The generator's fuel chain can draw power AFTER the Energy step. Seed
    // each retry with the previous pass's full consumption, bounded for
    // unsustainable chains. Four passes are not enough for AdvCoalLiquefier.
    for (let i = 0; i < 32; i++) {
      const previous = pass.generatorRuns
      pass = runPass(steps, targets, pass.consumed)
      if (Math.abs(pass.generatorRuns - previous) < EPS) break
    }
  }

  // Only materialize the final pass. Assigned but fully covered jobs stay
  // involved, without a zero-quantity intermediate or process.
  const raw = {}
  const intermediate = {}
  const byproducts = {}
  const processes = []
  const involved = new Set()
  for (const { item, recipe, output, need, runs } of steps) {
    if (recipe) involved.add(item)
    if (!output || !need) continue
    if (!Object.hasOwn(targets, item)) intermediate[item] = need
    processes.push({ recipe, runs, time: effectiveDuration(recipe) * runs, item })
  }
  // Unresolved demand is imported, including any feedback that cannot be
  // manufactured in one pass. Use leftover supply before charging imports.
  for (const [item, amount] of Object.entries(pass.demand)) {
    if (amount <= EPS) continue
    const have = pass.supply[item] || 0
    if (amount - have > EPS) raw[item] = amount - have
    if (have) pass.supply[item] = have - amount
  }
  for (const [k, v] of Object.entries(pass.supply)) {
    if (v > EPS) byproducts[k] = v
  }
  // User-forced imports are part of raw; keep inputs for the existing API.
  return { raw, inputs: {}, intermediate, byproducts, processes, involved, assigned }
}

// Standalone evaluation is exactly one pass, including when a seed is supplied.
export function evaluate (assigned, desired, imported = new Set(), opts = {}) {
  return solve(assigned, desired, { energyTarget: opts.energyTarget })
}

// Public entry — compatible with the old resolver.mjs call shape.
export function resolvePlan (desired, selectedRecipes = {}, imported = new Set(), opts = {}) {
  // Include the active generator before expansion without mutating saved choices.
  const Energy = opts.energyImported !== false ? null
    : selectedRecipes.Energy === undefined ? defaultPowerRecipe() : selectedRecipes.Energy
  const assigned = expandState(desired, { ...selectedRecipes, Energy }, imported)
  return solve(assigned, desired, { sizeGenerator: !!assigned.Energy })
}