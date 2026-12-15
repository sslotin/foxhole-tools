// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DOMWrapper, enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ReportWorkspace from './ReportWorkspace.vue'
import { PROFILE_KEY } from './profiles.mjs'
import { able, scan, select, button, item, shirtQuantity } from './workspace-fixture.mjs'
import { parseFormula, formulaTarget } from './formula.mjs'
import { importLegacyStockpileState } from './legacy-state.mjs'
import { validShare } from '../../netlify/functions/_shared/validation.mjs'

enableAutoUnmount(afterEach)
beforeEach(() => localStorage.clear())
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('bounds expression grammar; accepts arithmetic, fixed functions and own counts only', () => {
  const calculate = parseFormula('max(2, ceil(targetShirts / 20) - counts.RifleW) + (counts.Missing % 3)')
  expect(formulaTarget(calculate, {targetShirts: 400, counts: Object.create({ RifleW: 30 })})).toBe(20)
  expect(formulaTarget(calculate, {targetShirts: 400, counts: { RifleW: 10 }})).toBe(10)
  expect(formulaTarget(parseFormula('2 / 0'), {counts: {}})).toBe(null)
  expect(formulaTarget(parseFormula('1 - 4'), {counts: {}})).toBe(0)
  expect(formulaTarget(parseFormula('Math.min(1, 2)'), {counts: {}})).toBe(1)
  for (const input of ['globalThis.alert(1)', 'counts.constructor', 'counts.__proto__', 'counts["RifleW"]', '1;2', 'Math.random()', 'Math.constructor(1)', 'min(1)', 'targetShirts=0', '-'.repeat(60) + '1']) {
    expect(() => parseFormula(input), input).toThrow()
  }
})

it('compares the previous scan in the same timeline automatically, but accepts any other scan manually', async () => {
  const now = scan('active', {offset: 10, scope: able})
  const recent = scan('recent', {offset: 9, scope: { ...able, war: '141' }})
  const otherSite = scan('other', {offset: 8, scope: able, coords: 'X: 0.232 Y: 0.333'})
  const unknown = scan('unknown', {offset: 7})
  const older = scan('older', {offset: 4, scope: able, counts: { RifleW: 6 }})
  const earlier = [2,3].map(offset => scan(`prior-${offset}`, {offset, scope:able}))
  const oldest = scan('oldest', {offset: 1, scope: able})
  const wrapper = mount(ReportWorkspace, {props:{ mode: 'frontline', scans: [now, recent, otherSite, unknown, older, ...earlier, oldest], currentId: now.id }})
  expect(wrapper.get(item('RifleW')).element.parentElement.querySelector('.change').textContent).toBe('+3')
  expect(wrapper.text()).toContain('Bunker Base #1')
  expect(wrapper.find('[data-scan-id="oldest"]').exists()).toBe(false)
  await wrapper.get('button[aria-label="show older scans"]').trigger('click')
  await select(wrapper, 'oldest', true)
  expect(wrapper.vm.shareState().state.sourceIds).toEqual(['oldest'])
  for (const other of [recent, otherSite, unknown]) {
    await select(wrapper, other.id, true)
    expect(wrapper.vm.shareState().state.sourceIds).toEqual([other.id])
  }
  expect(wrapper.vm.shareState().scans.map(({id}) => id)).toEqual(['active','unknown'])
  expect(JSON.stringify(wrapper.vm.shareState())).not.toContain('private raw data')
  await select(wrapper, 'active')
  expect(wrapper.get('.report-tutorial h1').text()).toBe('Frontline logistics')
})

it('advances unlabeled diffs on paste and click, and keeps manual cross-base comparisons across reloads and shares', async () => {
  const scans = [3,1,2].map(n => scan(`s${n}`, { offset:n,counts:{RifleW:n*10} }))
  const other = scan('other', {subhex:'Mercy', offset:2.5, counts:{RifleW:42}})
  const props = {mode:'frontline', scans:[other,...scans], currentId:'s2', pasteRevision:1}
  const w = mount(ReportWorkspace, {props})
  const delta = view => view.get(item('RifleW')).element.parentElement.querySelector('.change')?.textContent
  expect(w.vm.shareState().state.sourceIds).toEqual(['s1'])
  await w.setProps({currentId:'s3', pasteRevision:2})
  expect(w.vm.shareState().state.sourceIds).toEqual(['s2'])
  expect(delta(w)).toBe('+10')
  await select(w, 's1')
  expect(w.vm.shareState().state.sourceIds).toEqual([])
  expect(delta(w)).toBeUndefined()
  expect(w.vm.shareView().targets[0].items).toEqual({ RifleW:10 })
  expect(validShare({ mode:'frontline', data:w.vm.shareView() })).toBe(true)
  await select(w, 's2')
  expect(w.vm.shareState().state.sourceIds).toEqual(['s1'])
  await select(w, 'other', true)
  expect(delta(w)).toBe('−22')
  const data = w.vm.shareView()
  expect(data.targets[0]).toMatchObject({items:{ RifleW:20 }, latestAt:scans[0].savedAt})
  expect(data.sources[0]).toMatchObject({subhex:'Mercy', items:{ RifleW:42 }})
  expect(validShare({ mode:'frontline', data })).toBe(true)
  expect(JSON.stringify(data)).not.toMatch(/private raw data|"id"|"scans"/)
  await w.setProps({scans:[...scans, {...other, ...able}]})
  expect(delta(w)).toBe('−22')
  w.unmount()
  const draft = w.emitted('suspend')[0][0]
  const resumed = mount(ReportWorkspace, {props:{...props, draft,pasteRevision:2}})
  expect(delta(resumed)).toBe('−22')
  await select(resumed,'other',true)
  expect(delta(resumed)).toBeUndefined()
  await select(resumed,'s2',true)
  expect(resumed.vm.shareState().state.sourceIds).toEqual([])
})

it('sets midline roles directly, rejects explicit conflicts, and preserves shippables under row filters', async () => {
  const a = scan('a', {midline: true, counts:{'SoldierSupplies-crated': 9, TruckW: 2}})
  const b = scan('b', {midline: true, subhex:'Mercy', scope: able})
  const c = scan('c', {midline: true, subhex:'Longstone', scope:{...able, war:'141'}})
  const duplicate = scan('duplicate', {midline: true, offset: 2})
  const wrapper = mount(ReportWorkspace, {props:{mode: 'midline', scans:[a,b,c,duplicate], currentId:'a'}})
  await select(wrapper,'duplicate',true)
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:[], sourceIds:['duplicate']})
  await select(wrapper,'a')
  await select(wrapper,'b',true)
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['a'], sourceIds:['b'], unverified:true})
  await select(wrapper,'c')
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['a'], sourceIds:['b']})
  expect(wrapper.find('.report-notice').exists()).toBe(false)
  const options = wrapper.findAll('.report-options button')
  expect(options.map(b => b.text())).toEqual(['empty','filtered','transfer'])
  expect(options.map(b => b.attributes('aria-pressed'))).toEqual(['true','true','false'])
  expect(wrapper.find('.report-options input,.export-buttons').exists()).toBe(false)
  const [zero, filtered] = options
  await zero.trigger('click')
  expect(wrapper.find(item('RifleW')).exists()).toBe(false)
  const shipping = wrapper.get(item('TruckW')).element.parentElement
  expect(shipping.querySelector('.target-count').textContent).toContain('2')
  await wrapper.get(item('BloodPlasma')).trigger('click')
  expect(wrapper.get(item('BloodPlasma')).element.parentElement.classList.contains('dimmed')).toBe(true)
  await filtered.trigger('click')
  expect(options.map(b => b.attributes('aria-pressed'))).toEqual(['false','false','false'])
  expect(wrapper.find(item('BloodPlasma')).exists()).toBe(false)
  expect(wrapper.find(item('TruckW')).exists()).toBe(true)
})

it('keeps the compact planner tools accessible and reflects partial filter selection', async () => {
  const wrapper = mount(ReportWorkspace, {props:{ mode:'midline', scans:[scan('a',{midline:true})], currentId:'a' }})
  const tools = wrapper.get('.planner-toggle')
  expect(tools.attributes('aria-expanded')).toBe('false')
  await tools.trigger('click')
  expect(wrapper.get('.filters').classes()).toContain('expanded')
  const all = wrapper.get('button.stockpile-filter')
  await all.trigger('click')
  await wrapper.get(item('SoldierSupplies')).trigger('click')
  expect(all.attributes('aria-pressed')).toBe('mixed')
  await all.trigger('click')
  expect(all.attributes('aria-pressed')).toBe('true')
  await wrapper.get('button[aria-label="Increase Soldier Supplies crates"]').trigger('click', {ctrlKey:true})
  expect(shirtQuantity(wrapper).element.value).toBe('10')
  await tools.trigger('click')
  expect(tools.attributes('aria-expanded')).toBe('false')
  expect(wrapper.vm.shareState().state.shoppingList.SoldierSupplies).toBe(10)
})

it('reaches the compact planner before the long list and returns focus on Escape', async () => {
  const wrapper = mount(ReportWorkspace, { attachTo:document.body, props:{ mode:'midline', scans:[scan('a',{midline:true})], currentId:'a' }})
  const tools = wrapper.get('.planner-toggle')
  const contents = wrapper.get('.filters')
  expect(tools.attributes('aria-controls')).toBe(contents.attributes('id'))
  const order = tools.element.compareDocumentPosition(shirtQuantity(wrapper).element)
  expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await tools.trigger('click')
  const first = contents.get('button')
  first.element.focus()
  await first.trigger('keydown', { key:'Escape' })
  expect(document.activeElement).toBe(tools.element)
  expect(tools.attributes('aria-expanded')).toBe('false')
  await tools.trigger('click')
  shirtQuantity(wrapper).element.focus()
  await nextTick()
  expect(tools.attributes('aria-expanded')).toBe('false')
})

it.each(['frontline', 'midline'])('leaves the %s report unchanged on right-click or Shift+F10', async mode => {
  const original = scan('a', { midline:mode === 'midline', scope:able })
  const wrapper = mount(ReportWorkspace, { props:{ mode, scans:[original], currentId:'a' } })
  const timestamp = wrapper.get('.time-box.target')
  const before = wrapper.vm.shareView()
  for (const [type, options] of [['contextmenu', {}], ['keydown', { key:'F10', shiftKey:true }]]) {
    await timestamp.trigger(type, options)
    expect(wrapper.find('.scan-label').exists()).toBe(false)
    expect(button(wrapper, 'download csv')).toBeUndefined()
    expect(wrapper.vm.shareView()).toEqual(before)
  }
})

it('loads only the selected legacy stockpiles, keeps their plan, and never writes a recipient profile', async () => {
  const a = scan('a', {midline:true}), b = scan('b', {midline:true, subhex:'Mercy'}), unused = scan('ignored', {midline:true})
  const sharedState = importLegacyStockpileState({type:'foxhole-stockpile-state',version:1,
    submissions:[a,b,unused].map(entry => ({report:entry.report,time:new Date(entry.savedAt).toISOString()})),
    targetIndices:[0],sourceIndices:[1],shoppingList:{SoldierSupplies:5},autofillCount:88,
    settings:{targetShirts:'300',targetShirtCrates:'120',warden:false},workspaceProfile:{targetShirtCrates:'200'}})
  expect(sharedState.scans.map(({id}) => id)).toEqual(['legacy-0', 'legacy-1'])
  expect(sharedState.state.profile).toMatchObject({targetShirts:300,targetShirtCrates:200})
  const wrapper = mount(ReportWorkspace,{props:{mode:'midline',scans:[unused],sharedState}})
  expect(wrapper.vm.shareState().state).toMatchObject({autofillCount:88,shoppingList:{SoldierSupplies:5},unverified:true})
  expect(wrapper.find('[data-scan-id="ignored"]').exists()).toBe(false)
  await wrapper.get('.faction').trigger('click')
  expect(localStorage.getItem(PROFILE_KEY)).toBeNull()
})

it.each([undefined, {...able, war:'141'}])('adds pasted stockpiles silently unless scope %j explicitly conflicts', async scope => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, scope:able, subhex:'Mercy'})
  const c = scan('c', {midline:true, scope, subhex:'Longstone'})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[a,b,c], currentId:'a'}})
  await shirtQuantity(wrapper).setValue('7')
  await select(wrapper,'a',true)
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:[],sourceIds:['a'],shoppingList:{SoldierSupplies:7}})
  await select(wrapper,'a')
  await wrapper.setProps({currentId:'b'})
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['a','b'],shoppingList:{SoldierSupplies:7}})
  await select(wrapper,'b',true)
  expect(wrapper.vm.shareState().state).toMatchObject({sourceIds:['b'],shoppingList:{SoldierSupplies:7}})
  await wrapper.setProps({currentId:'c'})
  expect(wrapper.find('.report-notice').exists()).toBe(false)
  expect(wrapper.vm.shareState().state).toMatchObject(scope
    ? {targetIds:['c'],sourceIds:[],shoppingList:{}}
    : {targetIds:['a','c'],sourceIds:['b'],shoppingList:{SoldierSupplies:7}})
  expect(shirtQuantity(wrapper).element.value).toBe(scope ? '0' : '7')
})

it('resumes local roles and crates across navigation without restoring deleted or preview scans', async () => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, scope:able, subhex:'Mercy'})
  const props = {mode:'midline', scans:[a,b], currentId:'a', pasteRevision:1}
  const first = mount(ReportWorkspace, {props})
  await select(first, 'b')
  await select(first, 'a', true)
  await shirtQuantity(first).setValue('17')
  const sharedState = first.vm.shareState()
  first.unmount()
  const draft = first.emitted('suspend')[0][0]
  expect(draft).not.toHaveProperty('scans')
  const resumed = mount(ReportWorkspace, {props:{...props,draft}})
  expect(resumed.vm.shareState().state).toMatchObject({targetIds:['b'],sourceIds:['a'],shoppingList:{SoldierSupplies:17}})
  const partial = mount(ReportWorkspace, {props:{...props,draft,scans:[b]}})
  expect(partial.vm.shareState().state).toMatchObject({targetIds:['b'],sourceIds:[],shoppingList:{SoldierSupplies:17}})
  const deleted = mount(ReportWorkspace, {props:{...props,draft:{...draft,transfer:true},scans:[]}})
  expect(deleted.vm.shareState().state).toMatchObject({targetIds:[],sourceIds:[],transfer:false})
  expect(deleted.vm.shareState().state.shoppingList).toEqual({})
  const preview = mount(ReportWorkspace, {props:{...props,sharedState}})
  preview.unmount()
  expect(preview.emitted('suspend')).toBeUndefined()
})

it.each(['delete', 'expire on paste'])('drops the plan when its last scan is lost: %s', async action => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, scope:{...able, war:'143'}})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:action === 'delete' ? [a,b] : [a], currentId:'a', pasteRevision:1}})
  await shirtQuantity(wrapper).setValue('7')
  if (action === 'delete') {
    vi.spyOn(globalThis, 'confirm').mockReturnValue(true)
    await wrapper.get('.time-box.target + .remove-scan').trigger('click')
    expect(wrapper.emitted('delete')).toEqual([['a']])
    await wrapper.setProps({scans:[b]})
    expect(wrapper.vm.shareState().state.targetIds).toEqual([])
    expect(wrapper.vm.shareState().state.shoppingList).toEqual({})
    await select(wrapper, 'b')
  } else {
    await wrapper.setProps({scans:[b], currentId:'b', pasteRevision:2})
  }
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['b'], sourceIds:[]})
  expect(wrapper.vm.shareState().state.shoppingList).toEqual({})
  expect(shirtQuantity(wrapper).element.value).toBe('0')
})

it.each(['a', 'b'])('keeps the other stockpile in its role when scan %s is removed', async removed => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, subhex:'Mercy'})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[a,b], currentId:'a'}})
  await select(wrapper, 'b', true)
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['a'],sourceIds:['b']})
  await wrapper.setProps({scans:[a,b].filter(scan => scan.id !== removed)})
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:removed === 'a' ? [] : ['a'], sourceIds:removed === 'b' ? [] : ['b']})
  expect(wrapper.vm.shareState().state.unverified).toBeUndefined()
})

it('adds unlabeled targets and refreshes public and reserve scans in place without comparing them', async () => {
  const stock = (id, name, offset) => scan(id, {midline:true, name, offset})
  const scans = [stock('a'), stock('b','Reserve'), stock('c','Other'), stock('d','Public',1), stock('e','Reserve',2)]
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans, currentId:'a'}})
  await shirtQuantity(wrapper).setValue('7')
  await wrapper.setProps({currentId:'b'})
  await select(wrapper,'c')
  await wrapper.setProps({currentId:'d'})
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['d','b','c'],sourceIds:[]})
  await select(wrapper,'b',true)
  await wrapper.setProps({currentId:'e',pasteRevision:1})
  await wrapper.setProps({pasteRevision:2})
  expect(wrapper.vm.shareState().state).toMatchObject({targetIds:['d','c'],sourceIds:['e'],shoppingList:{SoldierSupplies:7}})
  expect(wrapper.find('.report-notice').exists()).toBe(false)
})

it('resumes a deliberately combined unverified draft after changing a scan role', async () => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, subhex:'Mercy'})
  const props = {mode:'midline', scans:[a,b], currentId:'a', pasteRevision:1}
  const first = mount(ReportWorkspace, {props})
  await shirtQuantity(first).setValue('7')
  await select(first, 'b', true)
  await select(first, 'b')
  first.unmount()
  const draft = first.emitted('suspend')[0][0]
  const resumed = mount(ReportWorkspace, {props:{...props, draft}})
  expect(resumed.vm.shareState().state).toMatchObject({targetIds:['a','b'], sourceIds:[], shoppingList:{SoldierSupplies:7}, unverified:true})
  expect(button(resumed, 'combine scans')).toBeUndefined()
})

it('starts a new plan after deselecting the last scan without a clear button', async () => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, scope:{...able, war:'143'}})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[a,b], currentId:'a'}})
  await shirtQuantity(wrapper).setValue('7')
  expect(button(wrapper, 'clear')).toBeUndefined()
  await select(wrapper, 'a')
  await select(wrapper, 'b')
  expect(shirtQuantity(wrapper).element.value).toBe('0')
})

it('reopens the same scan after clearing when another valid paste keeps the same id', async () => {
  const a = scan('a', {midline:true})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[a], currentId:'a', pasteRevision:1}})
  await select(wrapper,'a')
  expect(wrapper.vm.shareState().state.targetIds).toEqual([])
  await wrapper.setProps({pasteRevision:2})
  expect(wrapper.vm.shareState().state.targetIds).toEqual(['a'])
})

it('keeps four-digit crate plans editable and caps shift-clicks at the shareable limit', async () => {
  const scans = [scan('a', { midline:true, scope:able }), scan('b', { midline:true, scope:able, name:'Reserve', counts:{'SoldierSupplies-crated':12000} })]
  const wrapper = mount(ReportWorkspace, { props:{mode:'midline', scans, currentId:'a'} })
  await select(wrapper, 'b', true)
  const input = shirtQuantity(wrapper)
  const change = (selector, options) => new DOMWrapper(input.element.parentElement.querySelector(selector)).trigger('click', options)
  await input.setValue('2000')
  await change('.decrease')
  expect(input.element.value).toBe('1999')
  await change('.increase', {ctrlKey:true})
  expect(input.element.value).toBe('2009')
  await change('.increase', {shiftKey:true})
  expect(input.element.value).toBe('9999')
  const data = wrapper.vm.shareState()
  expect(data.state.shoppingList).toEqual({SoldierSupplies:9999})
  const view = wrapper.vm.shareView()
  expect(view.shoppingList).toEqual({SoldierSupplies:9999})
  expect(view.sources[0]).toMatchObject({stockpileName:'Reserve',items:{'SoldierSupplies-crated':12000}})
  expect(validShare({mode:'midline', data:view})).toBe(true)
  await change('.decrease', {shiftKey:true})
  expect(input.element.value).toBe('0')
})

it('rejects fractional crate edits without changing the displayed or shared whole quantity', async () => {
  const a = scan('a', {midline:true})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[a], currentId:'a'}})
  const quantity = shirtQuantity(wrapper)
  await quantity.setValue('3')
  await quantity.setValue('2.5')
  expect(quantity.element.value).toBe('3')
  expect(wrapper.vm.shareState().state.shoppingList).toEqual({SoldierSupplies:3})
  await quantity.setValue('')
  expect(wrapper.vm.shareState().state.shoppingList).toEqual({})
})

it.each([able, undefined])('imports legacy JSON labels with second scope %j and refuses unmarked or conflicting scopes', secondScope => {
  const a = scan('a', {midline:true, scope:able})
  const b = scan('b', {midline:true, scope:secondScope, subhex:'Mercy'})
  const data = {type:'foxhole-stockpile-state', version:1, targetIndices:[0], sourceIndices:[1], unverified:!secondScope,
    submissions:[a,b].map(({report,savedAt,war,shard}) => ({report,time:new Date(savedAt).toISOString(),war,shard}))}
  const restored = importLegacyStockpileState(JSON.stringify(data))
  expect(restored.scans[0]).toMatchObject(able)
  expect(restored.state).toMatchObject({targetIds:['legacy-0'],sourceIds:['legacy-1'],unverified:!secondScope})
  if (!secondScope) expect(() => importLegacyStockpileState({...data,unverified:undefined})).toThrow('incompatible')
  for (const conflictingScope of [{...able,war:'141'}, {...able,shard:'charlie'}]) {
    const submissions = [data.submissions[0], {...data.submissions[1],...conflictingScope}]
    expect(() => importLegacyStockpileState({...data,submissions,unverified:true})).toThrow('incompatible')
  }
})

it('edits midline filter membership and order, crate targets, and separators', async () => {
  const a = scan('a', {midline:true})
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[a], currentId:'a'}})
  await shirtQuantity(wrapper).setValue('7')
  await wrapper.get('.fork').trigger('click')
  const preview = wrapper.get('[data-code="SoldierSupplies"] .line input')
  expect(preview.element.value).toBe('7')
  expect(preview.element.disabled).toBe(true)
  await wrapper.get('.add-filter').trigger('click')
  await wrapper.get('input[aria-label="filter name"]').setValue('medical overflow')
  expect(wrapper.find('.item-search').exists()).toBe(false)
  await wrapper.get('.editor-row .grip').trigger('dragstart')
  await wrapper.get('.filter-items').trigger('drop')
  await wrapper.get('[data-category][aria-expanded=true]').trigger('keydown', { key:'ArrowUp', altKey:true })
  await wrapper.get('input[aria-label="SoldierSupplies crate target"]').setValue('90')
  await button(wrapper,'+ separator').trigger('click')
  const { profile } = wrapper.vm.shareState().state
  expect(profile.order.at(-1)).toBeNull()
  expect(profile.filters.at(-2)).toEqual({name:'medical overflow', codes:['SoldierSupplies']})
  expect(profile.targets.SoldierSupplies).toBe(90)
  await wrapper.get('.gear').trigger('click')
  expect(wrapper.get(item('SoldierSupplies')).element.parentElement.textContent).toContain('/ 90')
  expect(shirtQuantity(wrapper).element.value).toBe('7')
  expect(shirtQuantity(wrapper).element.disabled).toBe(false)
})

it('keeps auto, zero and whole crate targets distinct through invalid edits and share serialization', async () => {
  const wrapper = mount(ReportWorkspace, {props:{mode:'midline', scans:[scan('a',{midline:true})], currentId:'a'}})
  await wrapper.get('.fork').trigger('click')
  const input = wrapper.get('input[aria-label="SoldierSupplies crate target"]')
  const target = () => wrapper.vm.shareState().state.profile.targets.SoldierSupplies
  await input.setValue('17')
  await input.setValue('17.3')
  expect(input.element.value).toBe('17')
  expect(target()).toBe(17)
  await input.setValue('18.8')
  expect(target()).toBe(17)
  await input.setValue('0')
  expect(target()).toBe(0)
  await input.setValue('')
  expect(target()).toBeUndefined()
})

it('keeps roles and the shopping list when labels are removed or restored', async () => {
  const a = scan('a', {midline: true, scope: able}), b = scan('b', {midline: true, subhex:'Mercy', scope: able})
  const wrapper = mount(ReportWorkspace, {props:{mode: 'midline', scans:[a,b], currentId:'a'}})
  await select(wrapper,'b',true)
  expect(wrapper.vm.shareState().state).toMatchObject({ targetIds:['a'], sourceIds:['b'] })
  await shirtQuantity(wrapper).setValue('7')
  await wrapper.setProps({ scans: [{...a, war: '', shard: ''}, b] })
  expect(wrapper.vm.shareState().state).toMatchObject({ targetIds:['a'], sourceIds:['b'], unverified:true })
  await wrapper.setProps({ scans: [a, b] })
  expect(wrapper.vm.shareState().state.unverified).toBeUndefined()
  expect(shirtQuantity(wrapper).element.value).toBe('7')
  expect(wrapper.find('.report-notice').exists()).toBe(false)
})

it('drops a suspended plan when a label change separates its saved sites', async () => {
  const a = scan('a', {midline:true, scope:able}), b = scan('b', {midline:true, scope:able, subhex:'Mercy'})
  const props = {mode:'midline', scans:[a,b], currentId:'a'}
  const first = mount(ReportWorkspace, {props})
  await select(first,'b',true)
  await shirtQuantity(first).setValue('7')
  first.unmount()
  const draft = first.emitted('suspend')[0][0]
  const resumed = mount(ReportWorkspace, {props:{...props,draft,scans:[a,{...b,war:'143'}]}})
  expect(resumed.vm.shareState().state).toMatchObject({ targetIds:['a'], sourceIds:[] })
  expect(resumed.vm.shareState().state.shoppingList).toEqual({})
  expect(resumed.text()).toContain('updated scan labels')
})

it('preserves export wall time, save time and existing scope in shared scans', () => {
  const a = { ...scan('a', {scope: able}), exportedAt: '2026.12.06-11.45.59' }
  const wrapper = mount(ReportWorkspace, {props:{mode: 'frontline', scans:[a], currentId:'a'}})
  const timeBox = wrapper.get('[data-scan-id="a"]')
  expect(timeBox.attributes('aria-label')).toContain('11:45:59 (timezone unknown), target')
  expect(wrapper.vm.shareView().targets[0]).toMatchObject({ ...able, savedAt:a.savedAt, exportedAt:a.exportedAt })
})
