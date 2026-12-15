import { expect, it } from 'vitest'
import { reactive, watch } from 'vue'
import { defaultSettings } from '../components/report-settings.mjs'
import { defaultProfile, loadProfiles, PROFILE_KEY, saveProfiles } from './profiles.mjs'

function memory(saved = {}) {
  let raw = JSON.stringify(saved)
  return {
    getItem: key => key === PROFILE_KEY ? raw : null,
    setItem(key, value) { if (key === PROFILE_KEY) raw = value },
    get saved() { return JSON.parse(raw) },
  }
}
const load = (storage, legacy) => loadProfiles('midline', storage, legacy)
const save = (storage, value, baseline, legacy) => saveProfiles('midline', storage, value, baseline, legacy)
const baseView = { targetShirtCrates:200, hiddenCrates:[], hideZero:false, hideFiltered:false }
const oldCustom = (id, warden, targets = {}) => ({ id:`custom-${id}`, name:`plan ${id}`, profile:{ warden, targets } })
const ids = side => side.entries.map(e => e.id)

it('splits the old list by entry faction, preserving the default edits, selections, and next ID', () => {
  const edits = {
    warden:false, order:['Bandages', null, 'Cloth'], targets:{ Bandages:16, Cloth:0 }, zero:{ Cloth:true },
    filters:[{ name:'medical', codes:['Bandages'] }, { name:'empty', codes:[] }],
    targetShirtCrates:'250', hiddenCrates:['Bandages'], hideZero:true, hideFiltered:true,
  }
  const entries = [{ id:'default', profile:edits }, oldCustom(4, false), oldCustom(1, true, { Cloth:9 }), oldCustom(2, false)]
  const storage = memory({ midline:{ entries, active:'default', next:10 } })
  const state = load(storage)
  expect(state.faction).toBe('colonial')
  expect(state.colonial.active).toBe('custom-10')
  expect(state.colonial.next).toBe(11)
  expect(ids(state.colonial)).toEqual(['default', 'custom-4', 'custom-2', 'custom-10'])
  expect(ids(state.warden)).toEqual(['default', 'custom-1'])
  expect(state.colonial.entries[0].profile).toEqual(defaultProfile('midline', { ...defaultSettings(), warden:false }))
  const previous = state.colonial.entries.at(-1)
  expect(previous).toMatchObject({ name:'previous default', profile:{ ...edits, targetShirtCrates:250 } })
  expect(previous).not.toHaveProperty('view')
  expect(state.colonial.entries[0].view).toEqual({ targetShirtCrates:250, hiddenCrates:['Bandages'], hideZero:true, hideFiltered:true })
  expect(state.colonial.entries[0].view.hiddenCrates).not.toBe(previous.profile.hiddenCrates)
  expect(state.warden.entries[0].view).toEqual(baseView)
  expect(state.warden.active).toBe('default')
  expect(storage.saved.midline.entries).toEqual(entries)
  expect(save(storage, state, JSON.stringify(state))).toBe(true)
  expect(load(storage)).toEqual(state)

  const selected = load(memory({ midline:{ entries, active:'custom-1', next:10 } }))
  expect(selected).toMatchObject({ faction:'warden', warden:{ active:'custom-1' }, colonial:{ active:'default' } })
  expect(selected.colonial.entries.at(-1).name).toBe('previous default')
})

it('preserves validated view-only edits without making a custom profile and keeps the old settings fallback local to its faction', () => {
  const legacy = { ...defaultSettings(), warden:false, targetShirts:400, hiddenItems:['Cloth'],
    targetShirtCrates:'50', hiddenCrates:['Bandages'], hideZero:true, hideFiltered:true }
  const fallback = load(memory(), legacy)
  expect(fallback.faction).toBe('colonial')
  expect(ids(fallback.colonial)).toEqual(['default'])
  expect(fallback.colonial.entries[0].view).toEqual({ targetShirtCrates:50, hiddenCrates:['Bandages'], hideZero:true, hideFiltered:true })
  expect(fallback.warden.entries[0].view).toEqual(baseView)
  const migrated = load(memory({ midline:{ entries:[{ id:'default', profile:{ targetShirtCrates:'1200',
    hiddenCrates:['Cloth', 'Cloth', 'bogus'], hideZero:true, hideFiltered:'true' } }] } }), legacy)
  expect(ids(migrated.colonial)).toEqual(['default'])
  expect(migrated.colonial.entries[0].view).toEqual({ targetShirtCrates:1000, hiddenCrates:['Cloth'], hideZero:true, hideFiltered:false })

  legacy.display.stockpile.exclude.push('Bandages', 'AmbulanceC')
  const layout = load(memory(), legacy)
  expect(layout.colonial.active).toBe('custom-1')
  expect(layout.colonial.entries[1].profile.order).not.toContain('Bandages')
  expect(layout.colonial.entries[1].profile).not.toHaveProperty('shippables')
  expect(layout.colonial.entries[0].profile.order).toContain('Bandages')
  expect(layout.colonial.entries[0].profile).not.toHaveProperty('shippables')
})

it('keeps canonical defaults immutable, while both default views are reactive and persist independently', () => {
  const storage = memory({ frontline:{ untouched:true }, midline:{ faction:'colonial', warden:{ entries:[{
    id:'default', name:'forged', profile:{ warden:false, order:[], targets:{ Cloth:55 } },
    view:{ targetShirtCrates:'75', hiddenCrates:['Cloth', 'Cloth', 'bad'], hideZero:'yes', hideFiltered:true, targets:{ Cloth:25 } },
  }] }, colonial:{ entries:[{ id:'default', profile:{ targetShirtCrates:50 } }] } } })
  const state = reactive(load(storage))
  const baseline = JSON.stringify(state)
  const warden = state.warden.entries[0], colonial = state.colonial.entries[0]
  expect(warden.name).toBe('default')
  expect(warden.profile).toEqual(defaultProfile('midline'))
  expect(() => warden.profile.order.reverse()).toThrow(TypeError)
  expect(() => { warden.profile.filters[0].codes.push('Cloth') }).toThrow(TypeError)
  expect(warden.view).toEqual({ targetShirtCrates:75, hiddenCrates:['Cloth'], hideZero:false, hideFiltered:true })
  expect(colonial.view).toEqual(baseView)
  expect(Object.getPrototypeOf(warden.view)).toBe(Object.prototype)

  let observed
  const stop = watch(() => colonial.view.targetShirtCrates, value => { observed = value }, { flush:'sync' })
  colonial.view.targetShirtCrates = 30
  stop()
  expect(observed).toBe(30)
  warden.view.hideZero = true
  warden.view.hiddenCrates.push('Bandages')
  warden.profile = { targets:{ Cloth:12 } }
  warden.view.order = ['Bandages']
  expect(save(storage, state, baseline)).toBe(true)
  expect(storage.saved.frontline).toEqual({ untouched:true })
  expect(storage.saved.midline.warden.entries[0].profile).toEqual(defaultProfile('midline'))
  expect(load(storage)).toMatchObject({ faction:'colonial', warden:{ entries:[{ view:{
    targetShirtCrates:75, hiddenCrates:['Cloth', 'Bandages'], hideZero:true, hideFiltered:true,
  } }] }, colonial:{ entries:[{ view:{ ...baseView, targetShirtCrates:30 } }] } })
  expect(storage.saved.midline.warden.entries[0].view).not.toHaveProperty('order')
})

it('merges independent stale edits but rejects conflicts or resurrection, including after a failed write', () => {
  const storage = memory({ midline:{ entries:[{ id:'default' }, oldCustom(1, true), oldCustom(2, false)] } })
  const a = load(storage), b = load(storage), draft = load(storage)
  const baseline = JSON.stringify(a)
  a.warden.entries[0].view.hideZero = true
  expect(save(storage, a, baseline)).toBe(true)
  b.warden.entries[1].profile.targets.Cloth = 17
  b.colonial.entries[0].view.hideFiltered = true
  b.warden.active = 'custom-1'
  expect(save(storage, b, baseline)).toBe(true)
  expect(load(storage)).toMatchObject({ warden:{ active:'custom-1', entries:[
    { view:{ hideZero:true } }, { profile:{ targets:{ Cloth:17 } } },
  ] }, colonial:{ entries:[{ view:{ hideFiltered:true } }, { id:'custom-2' }] } })
  draft.warden.entries[0].view.targetShirtCrates = 90
  const before = storage.getItem(PROFILE_KEY)
  expect(save(storage, draft, baseline)).toBe('conflict')
  expect(storage.getItem(PROFILE_KEY)).toBe(before)

  const deleted = load(storage), stale = load(storage)
  const beforeDeletion = JSON.stringify(deleted)
  stale.warden.entries[1].profile.targets.Cloth = 90
  expect(saveProfiles('midline', { ...storage, setItem() { throw new Error('full') } }, stale, beforeDeletion)).toBe(false)
  deleted.warden.entries.pop()
  deleted.warden.active = 'default'
  expect(save(storage, deleted, beforeDeletion)).toBe(true)
  expect(save(storage, stale, beforeDeletion)).toBe('conflict')
  expect(ids(load(storage).warden)).toEqual(['default'])
})
