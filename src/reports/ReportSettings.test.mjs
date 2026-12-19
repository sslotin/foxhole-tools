// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { nextTick, reactive } from 'vue'
import InventoryReport from '../components/InventoryReport.vue'
import ReportSettings from './ReportSettings.vue'
import { catalog, defaultFormula, defaultProfile, loadProfiles, rowGroups } from './profiles.mjs'
import { frontlineOrder } from './layout.mjs'

const A = 'SoldierSupplies'
const B = 'BloodPlasma'
const C = 'RifleW'
const D = 'RifleAmmo'
const box = { top: 0, left: 0, width: 100, height: 100 }
const picker = 'select[aria-label="crate to add to filter"]'
const category = (wrapper, index = 0) => wrapper.get(`[data-category="${index}"]`)
const up = node => node.trigger('keydown', { key:'ArrowUp', altKey:true })
const line = (wrapper, code) => wrapper.get(`[data-code="${code}"] .line`)
const control = (wrapper, label) => wrapper.get(`button[aria-label="${label}"]`)
const row = (wrapper, index) => wrapper.get(`[data-order-index="${index}"]`)
const chip = (wrapper, index) => wrapper.get(`[data-filter-index="${index}"]`)
const grip = (wrapper, index) => row(wrapper, index).get('.grip')
const button = (wrapper, text) => wrapper.findAll('button').find(node => node.text() === text)

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
function setup({ order = [A, B, C], filters = [{ name: 'one', codes: [A, B, C] }], mode = 'midline' } = {}) {
  const profile = reactive({ ...defaultProfile(mode), order, filters })
  const wrapper = mount(ReportSettings, { attachTo: document.body, props: { mode, profile, activeName: 'custom #1' } })
  return { wrapper, profile }
}

async function dropAt(target, coords) {
  target.element.getBoundingClientRect = () => box
  await target.trigger('dragover', coords)
  await target.trigger('drop', coords)
  expect(target.attributes('data-drop-edge')).toBeUndefined()
}

it.each(['frontline', 'midline'])('updates only the previous and next %s editor rows when hovering', async mode => {
  const updates = [], targets = []
  const profile = reactive(defaultProfile(mode))
  const wrapper = mount(ReportSettings, { props: { mode, profile }, global: { mixins: [{
    updated() {
      if (this.$el.classList?.contains('editor-row')) updates.push(this.$el.dataset.code)
      if (this.$el.classList?.contains('target-count')) targets.push(this.$el.closest('.editor-row')?.dataset.code)
    },
  }] } })
  const [first, second] = wrapper.findAll('.editor-row[data-order-index]')
  await first.trigger('mouseenter')
  expect(updates.length).toBe(1)
  updates.length = 0
  await second.trigger('mouseenter')
  expect(updates.sort()).toEqual([first, second].map(row => row.attributes('data-code')).sort())
  if (mode === 'midline') {
    targets.length = 0
    await second.get('.crate-target').setValue('127')
    expect(targets.length).toBe(1)
    expect(targets[0]).toBe(second.attributes('data-code'))
    expect(second.get('.target-count .target').text()).toBe('/ 127')
  }
})

it('keeps self-drops inert and moves to either side of a row without an index shift', async () => {
  const { wrapper, profile } = setup()
  for (const clientY of [10, 90]) {
    await grip(wrapper, 1).trigger('dragstart')
    const target = row(wrapper, 1)
    target.element.getBoundingClientRect = () => box
    await target.trigger('dragover', { clientY })
    expect(target.attributes('data-drop-edge')).toBeUndefined() // don't open a gap for a no-op
    await target.trigger('drop', { clientY })
    expect(profile.order).toEqual([A, B, C])
  }
  await grip(wrapper, 0).trigger('dragstart')
  await dropAt(row(wrapper, 1), { clientY: 90 })
  expect(profile.order).toEqual([B, A, C])
  await grip(wrapper, 2).trigger('dragstart')
  await dropAt(row(wrapper, 0), { clientY: 10 })
  expect(profile.order).toEqual([C, B, A])
  await grip(wrapper, 0).trigger('dragstart')
  await wrapper.get('.drop-zone').trigger('drop')
  expect(profile.order).toEqual([B, A, C])
})

it('adds unlisted rows at the boundary, unlists without erasing targets or filter membership, and ignores a cancelled drag', async () => {
  const { wrapper, profile } = setup({ order: [A, B], filters: [{ name: 'one', codes: [A, D] }] })
  profile.targets[D] = 9
  const unlisted = line(wrapper, D)
  await unlisted.trigger('mouseenter')
  expect(wrapper.find('.unlisted-rows .crate-target').exists()).toBe(false)
  await unlisted.trigger('dragstart')
  await unlisted.trigger('dragend')
  await wrapper.get('.drop-zone').trigger('drop')
  expect(profile.order).toEqual([A, B])
  await unlisted.trigger('dragstart')
  await dropAt(row(wrapper, 0), { clientY: 90 })
  expect(profile.order).toEqual([A, D, B])
  await grip(wrapper, 1).trigger('dragstart')
  await wrapper.get('.unlisted-rows').trigger('drop')
  expect(profile.order).toEqual([A, B])
  expect(profile.targets[D]).toBe(9)
  expect(profile.filters[0].codes).toEqual([A, D])
})

it.each(['frontline', 'midline'])('previews both directions across the %s unlisted divider without editing the profile until drop', async mode => {
  const { wrapper, profile } = setup({ mode, order: [A, B] })
  const listed = wrapper.get(mode === 'frontline' ? '.frontline-group' : '.listed-rows')
  const unlisted = wrapper.get('.unlisted-rows')
  const codes = section => section.findAll('.editor-row').filter(node => node.element.style.display !== 'none').map(node => node.attributes('data-code'))
  const source = unlisted.get(`[data-code="${D}"]`)
  const original = codes(unlisted)
  await source.get('.grip').trigger('dragstart')
  row(wrapper, 0).element.getBoundingClientRect = () => box
  await row(wrapper, 0).trigger('dragover', { clientY: 10 })
  expect(codes(listed)).toEqual([D, A, B])
  expect(source.element.isConnected).toBe(true)
  expect(source.isVisible()).toBe(false)
  await row(wrapper, 0).trigger('dragover', { clientY: 90 })
  expect(codes(listed)).toEqual([A, D, B])
  expect(profile.order).toEqual([A, B])
  await listed.get('.preview').trigger('drop')
  expect(profile.order).toEqual([A, D, B])
  expect(wrapper.find('.preview').exists()).toBe(false)

  const handle = grip(wrapper, 1)
  await handle.trigger('dragstart')
  await unlisted.trigger('dragover')
  expect(codes(unlisted)).toEqual(original)
  expect(codes(listed)).toEqual([A, B])
  expect(profile.order).toEqual([A, D, B])
  await handle.trigger('dragend')
  expect(codes(listed)).toEqual([A, D, B])
  expect(codes(unlisted)).not.toContain(D)
  await handle.trigger('dragstart')
  await unlisted.trigger('dragover')
  await unlisted.get('.preview').trigger('drop')
  expect(profile.order).toEqual([A, B])
  expect(codes(unlisted)).toEqual(original)
})

it('clears an insertion preview over invalid targets and copies to filters without listing', async () => {
  const { wrapper, profile } = setup({ order: [A] })
  const source = line(wrapper, D)
  await source.trigger('dragstart')
  await wrapper.get('.drop-zone').trigger('dragover')
  expect(source.isVisible()).toBe(false)
  await wrapper.get('.unlisted-rows').trigger('dragover')
  expect(source.isVisible()).toBe(true)
  expect(wrapper.find('.preview').exists()).toBe(false)
  await row(wrapper, 0).trigger('dragover')
  await category(wrapper).trigger('dragover')
  expect(wrapper.find('.preview').exists()).toBe(false)
  await category(wrapper).trigger('drop')
  expect(profile.filters[0].codes).toContain(D)
  expect(profile.order).toEqual([A])
})

it('reorders and removes an existing separator and drops a fresh separator between rows', async () => {
  const { wrapper, profile } = setup({ order: [A, null, B, null, C] })
  await grip(wrapper, 3).trigger('dragstart')
  await dropAt(row(wrapper, 0), { clientY: 10 })
  expect(profile.order).toEqual([null, A, null, B, C])
  await row(wrapper, 2).get('[aria-label="remove separator"]').trigger('click')
  expect(profile.order).toEqual([null, A, B, C])
  await button(wrapper, '+ separator').trigger('dragstart')
  await dropAt(row(wrapper, 2), { clientY: 90 })
  expect(profile.order).toEqual([null, A, B, null, C])
  expect(wrapper.findAll('.editor-row.separator')).toHaveLength(2)
})

it('adds, arranges and unlists rows by keyboard, keeping focus even for separators', async () => {
  const { wrapper, profile } = setup({ order: [A, B] })
  await line(wrapper, D).trigger('keydown', { key:'Enter' })
  expect(profile.order).toEqual([A, B, D])
  expect(document.activeElement).toBe(line(wrapper, D).element)
  await up(line(wrapper, D))
  expect(profile.order).toEqual([A, D, B])
  await button(wrapper, '+ separator').trigger('click')
  await up(grip(wrapper, 3))
  expect(profile.order).toEqual([A, D, null, B])
  expect(document.activeElement).toBe(grip(wrapper, 2).element)
  await control(wrapper, 'remove separator').trigger('click')
  expect(profile.order).toEqual([A, D, B])
  expect(document.activeElement).toBe(line(wrapper, B).element)
  await control(wrapper, `unlist ${D}`).trigger('click')
  expect(profile.order).toEqual([A, B])
})

it('lists medic armor immediately after the matching medic uniform in both midline defaults', () => {
  for (const suffix of ['W', 'C']) {
    const profile = defaultProfile('midline')
    const index = profile.order.indexOf(`MedicUniform${suffix}`)
    expect(index).toBeGreaterThan(0)
    expect(profile.order[index + 1]).toBe(`ArmourMedicUniform${suffix}`)
    expect(profile.filters.find(f => f.name === 'uniforms').codes).toContain(`ArmourMedicUniform${suffix}`)
  }
})

it('copies a crate at a filter drop boundary without moving the report row or duplicating membership', async () => {
  const { wrapper, profile } = setup({ filters: [{ name: 'one', codes: [A, C] }] })
  await category(wrapper).trigger('click')
  await grip(wrapper, 1).trigger('dragstart')
  await dropAt(chip(wrapper, 1), { clientY: 10 })
  expect(profile.filters[0].codes).toEqual([A, B, C])
  expect(profile.order).toEqual([A, B, C])
  await grip(wrapper, 1).trigger('dragstart')
  await wrapper.get('.filter-items').trigger('drop')
  expect(profile.filters[0].codes).toEqual([A, B, C])
})

it('reorders filter chips on either side and does not apply a drag begun in another filter', async () => {
  const { wrapper, profile } = setup({ filters: [{ name: 'one', codes: [A, B, C] }, { name: 'two', codes: [B, A] }] })
  await category(wrapper).trigger('click')
  await chip(wrapper, 0).trigger('dragstart')
  await dropAt(chip(wrapper, 0), { clientY: 90 })
  expect(profile.filters[0].codes).toEqual([A, B, C])
  await chip(wrapper, 0).trigger('dragstart')
  await dropAt(chip(wrapper, 1), { clientY: 90 })
  expect(profile.filters[0].codes).toEqual([B, A, C])
  await chip(wrapper, 2).trigger('dragstart')
  await dropAt(chip(wrapper, 0), { clientY: 10 })
  expect(profile.filters[0].codes).toEqual([C, B, A])
  await chip(wrapper, 1).trigger('dragstart')
  await category(wrapper, 1).trigger('click')
  await wrapper.get('.filter-items').trigger('drop')
  expect(profile.filters[1].codes).toEqual([B, A])
})

it('adds, moves and removes filter members without a pointer and keeps focus at the new position', async () => {
  const { wrapper, profile } = setup({ filters: [{ name: 'one', codes: [A] }] })
  await category(wrapper).trigger('click')
  await wrapper.get(picker).setValue(D)
  await control(wrapper, 'add to filter').trigger('click')
  expect(profile.filters[0].codes).toEqual([A, D])
  expect(document.activeElement).toBe(wrapper.get(picker).element)
  await up(chip(wrapper, 1))
  expect(profile.filters[0].codes).toEqual([D, A])
  expect(document.activeElement).toBe(chip(wrapper, 0).element)
  await control(wrapper, `remove ${D} from filter`).trigger('click')
  expect(document.activeElement).toBe(control(wrapper, `remove ${A} from filter`).element)
  await control(wrapper, `remove ${A} from filter`).trigger('click')
  expect(profile.filters[0].codes).toEqual([])
  expect(document.activeElement).toBe(wrapper.get(picker).element)
})

it('keeps focus available when adding, reordering and deleting filters', async () => {
  const { wrapper, profile } = setup()
  await wrapper.get('.add-filter').trigger('click')
  expect(document.activeElement).toBe(wrapper.get('[aria-label="filter name"]').element)
  await up(category(wrapper, 1))
  expect(profile.filters.map(filter => filter.name)).toEqual(['filter 2', 'one'])
  expect(category(wrapper).attributes('aria-expanded')).toBe('true')
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValue(true)
  vi.stubGlobal('confirm', confirm)
  await control(wrapper, 'delete filter').trigger('click')
  expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/delete.*filter 2/))
  expect(profile.filters).toHaveLength(2)
  await control(wrapper, 'delete filter').trigger('click')
  expect(document.activeElement).toBe(category(wrapper).element)
  await category(wrapper).trigger('click')
  await control(wrapper, 'delete filter').trigger('click')
  expect(profile.filters).toEqual([])
  expect(document.activeElement).toBe(wrapper.get('.add-filter').element)
})

it('leaves unrelated file drags over filter members to the document importer', async () => {
  const { wrapper, profile } = setup()
  await category(wrapper).trigger('click')
  const received = []
  const record = event => received.push([event.type, event.defaultPrevented])
  document.addEventListener('dragover', record)
  document.addEventListener('drop', record)
  try {
    const dataTransfer = { types: ['Files'] }
    await chip(wrapper, 0).trigger('dragover', { dataTransfer })
    await chip(wrapper, 0).trigger('drop', { dataTransfer })
  } finally {
    document.removeEventListener('dragover', record)
    document.removeEventListener('drop', record)
  }
  expect(received).toEqual([['dragover', false], ['drop', false]])
  expect(profile.filters[0].codes).toEqual([A, B, C])
})

it('returns to an existing filter after profile replacement and clears stale drag and add state', async () => {
  const { wrapper } = setup({ filters: [{ name: 'one', codes: [] }, { name: 'two', codes: [] }] })
  await category(wrapper, 1).trigger('click')
  await wrapper.get(picker).setValue(A)
  await grip(wrapper, 0).trigger('dragstart')
  const profile = reactive({ ...defaultProfile('midline'), filters: [{ name: 'replacement', codes: [] }] })
  await wrapper.setProps({ profile })
  expect(category(wrapper).attributes('aria-expanded')).toBe('false')
  await category(wrapper).trigger('click')
  expect(wrapper.get(picker).element.value).toBe('')
  await wrapper.get('.filter-items').trigger('drop')
  expect(profile.filters[0].codes).toEqual([])
})

it('edits wrapped formulas on listed and newly dragged items without changing evaluation or blank fallback', async () => {
  const { wrapper, profile } = setup({ order: [A], mode: 'frontline' })
  await wrapper.setProps({ counts: { [A]: 478, [D]: 1406 } })
  const field = code => wrapper.get(`textarea[aria-label="${code} target formula"]`)
  const status = code => wrapper.get(`#${field(code).attributes('aria-describedby')}`)
  const original = field(A).element.value
  const text = 'Math.max(\n  targetShirts * 2,\n  counts.SoldierSupplies + counts.RifleAmmo * 3\n)'
  await field(A).setValue(text)
  expect(profile.formulas[A]).toBe(text)
  expect(field(A).attributes('aria-invalid')).toBe('false')
  expect(status(A).text()).toBe('/ 4696')
  await field(A).setValue('Math.max(')
  expect(field(A).attributes('aria-invalid')).toBe('true')
  expect(status(A).classes()).toContain('invalid')
  await field(A).setValue('')
  expect(profile.formulas[A]).toBeUndefined()
  expect(field(A).element.value).toBe(original)

  await wrapper.get(`.unlisted-rows [data-code="${D}"] .item`).trigger('dragstart')
  await dropAt(row(wrapper, 0), { clientY: 90 })
  await field(D).setValue(text)
  expect(profile.formulas[D]).toBe(text)
  expect(field(D).element.value).toBe(text)
  expect(status(D).text()).toBe('/ 4696')
})

it('places both add actions below filters without a list search or vehicle preferences', () => {
  const { wrapper } = setup()
  expect(wrapper.find('.shippable-editor, input[type="search"]').exists()).toBe(false)
  expect(wrapper.findAll('.filter-editor > .add-actions button').map(b => b.text())).toEqual(['+ filter', '+ separator'])
  expect(wrapper.find('.listed-rows + .unlisted-rows').exists()).toBe(true)
})

it('copies a crate directly to a closed filter, then drags the filter without reordering the crate list', async () => {
  const { wrapper, profile } = setup({ filters:[{ name:'first', codes:[] }, { name:'second', codes:[B] }] })
  await line(wrapper, A).trigger('dragstart')
  await dropAt(category(wrapper, 1), { clientY:10 })
  expect(profile.filters[1].codes).toEqual([B,A])
  await category(wrapper, 1).trigger('dragstart')
  await dropAt(category(wrapper), { clientY:10 })
  expect(profile.filters[0]).toEqual({ name:'second', codes:[B,A] })
  expect(profile.order).toEqual([A,B,C])
})

it('supports clearing and retyping a custom formula without appending to the built-in value', async () => {
  const { wrapper, profile } = setup({ order: [A], mode: 'frontline' })
  const field = wrapper.get(`[aria-label="${A} target formula"]`)
  const original = field.element.value
  field.element.focus()
  await field.setValue('400')
  await field.setValue('')
  expect(profile.formulas[A]).toBeUndefined()
  expect(field.element.value).toBe('')
  await field.setValue(field.element.value + '5')
  expect(profile.formulas[A]).toBe('5')
  await field.setValue('')
  await field.trigger('blur')
  expect(field.element.value).toBe(original)
})

it('rejects an oversized formula insertion as a whole, allowing an exact-limit selection replacement', async () => {
  const { wrapper, profile } = setup({ order: [A], mode: 'frontline' })
  const field = wrapper.get(`[aria-label="${A} target formula"]`)
  await field.setValue('10 * 1')
  field.element.setSelectionRange(5, 6)
  const insert = data => field.element.dispatchEvent(new InputEvent('beforeinput', { data, inputType: 'insertFromPaste', cancelable: true }))
  expect(insert('1'.padEnd(235) + '+ 2')).toBe(false)
  expect(profile.formulas[A]).toBe('10 * 1')
  expect(insert('1'.padEnd(235))).toBe(true)
  await field.setValue('20'.padEnd(240) + ' * 2')
  expect(field.element.value).toBe('10 * 1')
  expect(wrapper.get('[role="alert"]').text()).toContain('240')
  await field.setValue('10 * 2')
  expect(profile.formulas[A]).toBe('10 * 2')
})

it('shows all filter members without a search and discards stale choices when switching filters', async () => {
  const { wrapper, profile } = setup({ filters: [{name:'first', codes:[C, A, B, D]}, {name:'other', codes:[]}] })
  await category(wrapper).trigger('click')
  expect(wrapper.find('.filter-editor input[type="search"]').exists()).toBe(false)
  expect(wrapper.findAll('.filter-item')).toHaveLength(4)
  await up(chip(wrapper, 3))
  expect(profile.filters[0].codes).toEqual([C, A, D, B])
  await control(wrapper, `remove ${D} from filter`).trigger('click')
  expect(document.activeElement).toBe(control(wrapper, `remove ${B} from filter`).element)
  const options = wrapper.get(picker).findAll('option').map(node => node.element.value)
  expect(options).toContain(D)
  expect(options).not.toContain(C)
  await wrapper.get(picker).setValue(D)
  await category(wrapper, 1).trigger('click')
  expect(control(wrapper, 'add to filter').element.disabled).toBe(true)
  expect(profile.filters[1].codes).toEqual([])
})

it('focuses a newly appended separator', async () => {
  const { wrapper, profile } = setup({ order: [A, B] })
  await button(wrapper, '+ separator').trigger('click')
  expect(profile.order).toEqual([A, B, null])
  expect(document.activeElement).toBe(grip(wrapper, 2).element)
})

it('scrolls reordered rows into view', async () => {
  const { wrapper, profile } = setup()
  const moved = line(wrapper, B)
  moved.element.focus()
  const scroll = vi.spyOn(moved.element, 'scrollIntoView')
  await up(moved)
  expect(profile.order).toEqual([B, A, C])
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
})

it('keeps names unchanged when cancelling edits or blanking a filter name', async () => {
  const { wrapper, profile } = setup()
  await category(wrapper).trigger('click')
  const filter = wrapper.get('input[aria-label="filter name"]')
  filter.element.value = 'unintended'
  await filter.trigger('keydown', { key:'Escape' })
  expect(filter.element.value).toBe('one')
  await filter.setValue('   ')
  expect(filter.element.value).toBe('one')
  expect(profile.filters[0].name).toBe('one')
})

it('releases focused targets after listing a crate without erasing its value', async () => {
  const { wrapper, profile } = setup({ order: [A] })
  await line(wrapper, B).trigger('keydown', { key:'Enter' })
  for (const code of [A, B]) {
    const field = wrapper.get(`[aria-label="${code} crate target"]`)
    field.element.focus()
    await field.setValue('25')
    await field.trigger('wheel', { deltaY: -120 })
    expect(document.activeElement).not.toBe(field.element)
    expect(profile.targets[code]).toBe(25)
  }
})


it.each([true, false])('unlists opposing uniforms and faction-specific additions in the default frontline profile (warden: %s)', warden => {
  const { order } = loadProfiles('frontline')[warden ? 'warden' : 'colonial'].entries[0].profile
  const enemy = warden ? 'C' : 'W'
  const unlisted = warden ? ['ATRPGShortC'] : ['ATRPGUtilityW', 'ATRocketAmmo', 'MortarAT', 'MortarAmmoAT']
  expect(order).toEqual(frontlineOrder.filter(code => !code?.endsWith(`Uniform${enemy}`) && !unlisted.includes(code)))
  const own = warden ? 'W' : 'C'
  expect(order[order.indexOf(`MedicUniform${own}`) + 1]).toBe(`ArmourMedicUniform${own}`)
  expect(defaultFormula(`ArmourMedicUniform${own}`, warden)).toBe('1 * targetShirts / 100')
  expect(order).toContain(`Rifle${enemy}`)
  expect(defaultProfile('midline', { warden }).order).toContain(`MedicUniform${enemy}`)
})

it('keeps all 16 frontline columns and uses unlisted items only as drag sources', async () => {
  const order = defaultProfile('frontline').order
  const { wrapper, profile } = setup({ mode: 'frontline', order })
  const codes = section => section.findAll('.frontline-tile').map(node => node.attributes('data-code'))
  const groups = wrapper.findAll('.frontline-group')
  expect(groups).toHaveLength(16)
  expect(wrapper.findAll('button.column-stat')).toHaveLength(16)
  expect(wrapper.findAll('button.column-stat').filter(s => s.text() === '+ stat')).toHaveLength(8)
  expect(groups.map(codes)).toEqual(rowGroups(order))
  const unlisted = wrapper.get('.unlisted-rows')
  expect(codes(unlisted).sort()).toEqual(catalog.frontline.filter(code => !order.includes(code)).sort())
  const source = unlisted.get('[data-code="MedicUniformC"]')
  await source.trigger('mouseenter')
  await source.get('.item').trigger('click')
  expect(unlisted.find('.tile-settings, button').exists()).toBe(false)
  expect(source.get('.item').attributes('draggable')).toBe('true')
  expect(profile.order).not.toContain('MedicUniformC')
  expect(wrapper.findAll('.editor-row')).toHaveLength(catalog.frontline.length)
  expect(wrapper.findAll('img.grip')).toHaveLength(catalog.frontline.length)
  expect(wrapper.findAll('textarea')).toHaveLength(order.filter(Boolean).length)
  expect(wrapper.findAll('.zero input')).toHaveLength(order.filter(Boolean).length)
  expect(grip(wrapper, 0).attributes('src')).toBe('/icons/SoldierSupplies.png')
  profile.warden = !profile.warden
  await wrapper.setProps({ counts: {} })
  expect(wrapper.findAll('.frontline-group').map(codes)).toEqual(rowGroups(order))
})

it('previews filled and empty stats on hover without closing a focused draft or swallowing the first click', async () => {
  const { wrapper, profile } = setup({ mode:'frontline', order:[A,null,C] })
  profile.stats[1] = { text:'', formula:'' }
  await nextTick()
  const [first, second] = wrapper.findAll('.stat-editor')
  expect(second.get('button').text()).toBe('+ stat')
  await first.trigger('mouseenter')
  expect(first.find('.stat-fields').exists()).toBe(true)
  await first.trigger('mouseleave')
  expect(first.find('.stat-fields').exists()).toBe(false)
  await second.trigger('mouseenter')
  expect(second.find('.stat-fields').exists()).toBe(true)
  await second.get('button').trigger('click')
  const field = second.get('input')
  field.element.focus()
  await second.trigger('mouseleave')
  await first.trigger('mouseenter')
  expect(document.activeElement).toBe(field.element)
  expect(first.find('.stat-fields').exists()).toBe(false)
  await field.trigger('keydown', { key:'Escape' })
  expect(second.find('.stat-fields').exists()).toBe(false)
})

it('rejects a pasted stat formula rather than saving a truncated calculation', async () => {
  const { wrapper, profile } = setup({ mode:'frontline', order:[A,null,C] })
  await control(wrapper, 'edit column 2 stat').trigger('click')
  const field = wrapper.get('[aria-label="column 2 stat formula"]')
  await field.setValue('10')
  field.element.select()
  const data = '100'.padEnd(1024) + '+ 2'
  expect(field.element.dispatchEvent(new InputEvent('beforeinput', { data, inputType:'insertFromPaste', cancelable:true }))).toBe(false)
  await field.setValue(data)
  expect(field.element.value).toBe('10')
  expect(wrapper.get('[role="alert"]').text()).toContain('1024')
  expect(profile.stats[1].formula).toBe('10')
  await field.setValue('2'.padEnd(1024))
  expect(profile.stats[1].formula.length).toBe(1024)
  expect(wrapper.find('[role="alert"]').exists()).toBe(false)
})

it('keeps a stat with its column through a drag that empties the previous column', async () => {
  const { wrapper, profile } = setup({ mode:'frontline', order:[A,null,C] })
  await wrapper.setProps({ counts:{ [C]:7 }, targetShirts:12 })
  const stat = control(wrapper, 'edit column 2 stat')
  await stat.trigger('click')
  const formula = wrapper.get('[aria-label="column 2 stat formula"]')
  await wrapper.get('[aria-label="column 2 stat text"]').setValue('needed')
  await formula.setValue('targetShirts - counts.RifleW')
  expect(stat.text()).toBe('5 needed')
  await formula.setValue('1 / 0')
  expect(formula.attributes('aria-invalid')).toBe('true')
  await formula.setValue('counts.RifleW / 2')
  await grip(wrapper, 0).trigger('dragstart')
  await dropAt(row(wrapper, 2), { clientY:10 })
  expect(profile.order).toEqual([null,A,C])
  const activeReport = { items:{ [C]:{ count:7 } } }
  const report = mount(InventoryReport, { props:{ profile, activeReport }, global:{ provide:{ settings:profile } } })
  expect(report.findAll('.column-stat').map(s => s.text())).toEqual(['0 live guns','3.5 needed'])
})

it('uses the scanned inventory tiles and deltas, without normal item actions or a header above them', async () => {
  const { wrapper, profile } = setup({ mode: 'frontline', order: [A, null, B, C] })
  const activeReport = { items: { [A]: { count: 100 }, [B]: { count: 9 } } }
  const referenceReport = { items: { [B]: { count: 3 } } }
  await wrapper.setProps({ activeReport, referenceReport, counts: { [A]: 100, [B]: 9 } })
  const plain = mount(InventoryReport, { props: { profile, activeReport, referenceReport }, global: { provide: { settings: profile } } })
  const grid = wrapper.get('.inventory-report.compact')
  expect(wrapper.element.firstElementChild).toBe(grid.element)
  expect(grid.element.firstElementChild).toBe(grid.get('.section').element)
  expect(wrapper.find('h2, .help, .drop-zone, input[type="range"], [data-item-code]').exists()).toBe(false)
  for (const [index, section] of [[0, 0], [2, 1]]) {
    const tile = row(wrapper, index).get('.item')
    const original = plain.findAll('.section')[section].get('.item')
    expect(tile.text()).toBe(original.text())
    expect(tile.get('img').attributes('src')).toBe(original.get('img').attributes('src'))
    expect(tile.get('.count').attributes('style')).toBe(original.get('.count').attributes('style'))
  }
  expect(row(wrapper, 2).get('.change').text()).toBe('+6')
  expect(row(wrapper, 3).get('.count').text()).toMatch(/^0/)
  await row(wrapper, 2).get('.item').trigger('click')
  expect(profile.hiddenItems).toEqual([])
  expect(row(wrapper, 2).get('.item').attributes('aria-expanded')).toBe('true')
})

it('shows one editor on hover or focus, keeps its draft while typing and hides it during whole-tile drag', async () => {
  const { wrapper, profile } = setup({ mode: 'frontline', order: [A, B] })
  const first = row(wrapper, 0)
  const second = row(wrapper, 1)
  const panel = first.get('.tile-settings')
  const tile = first.get('.item')
  expect(tile.attributes('draggable')).toBe('true')
  const target = tile.get('.count .computed-target')
  const remove = first.get('.tile-action')
  expect(panel.find('.computed-target, .tile-action').exists()).toBe(false)
  expect(panel.get('.target-formula').text()).toContain('target formula')
  expect(panel.isVisible()).toBe(false)
  expect(target.isVisible()).toBe(false)
  expect(remove.isVisible()).toBe(false)
  await first.trigger('mouseenter')
  expect(panel.isVisible()).toBe(true)
  expect(target.isVisible()).toBe(true)
  expect(remove.isVisible()).toBe(true)
  await first.trigger('mouseleave')
  expect(panel.isVisible()).toBe(false)
  tile.element.focus()
  await nextTick()
  expect(panel.isVisible()).toBe(true)
  const field = panel.get('textarea')
  field.element.focus()
  await field.setValue('')
  await first.trigger('mouseleave')
  await second.trigger('mouseenter')
  expect(panel.isVisible()).toBe(true)
  expect(second.get('.tile-settings').isVisible()).toBe(false)
  expect(field.element.value).toBe('')
  await field.setValue('0')
  expect(target.text()).toBe('/ 0')
  await field.setValue('123')
  expect(target.text()).toBe('/ 123')
  await field.trigger('keydown', { key: 'Escape' })
  expect(target.isVisible()).toBe(false)
  expect(remove.isVisible()).toBe(false)
  expect(panel.isVisible()).toBe(false)
  expect(document.activeElement).toBe(tile.element)
  await tile.trigger('click')
  await tile.trigger('dragstart')
  await second.trigger('mouseenter')
  expect(panel.isVisible()).toBe(false)
  expect(second.get('.tile-settings').isVisible()).toBe(false)
  await dropAt(second, { clientY: 90 })
  expect(profile.order).toEqual([B, A])
  expect(profile.formulas[A]).toBe('123')
})

it('ignores a late focusout when dragging a focused tile into another column', async () => {
  const { wrapper, profile } = setup({ mode:'frontline', order:[A,null,B] })
  const old = row(wrapper, 0)
  const tile = old.get('.item')
  tile.element.focus()
  await tile.trigger('dragstart')
  await dropAt(row(wrapper, 2), { clientY:10 })
  expect(profile.order).toEqual([null,A,B])
  expect(old.element.isConnected).toBe(false)
  await old.trigger('focusout')
  expect(row(wrapper, 1).get('.item').attributes('aria-expanded')).toBe('false')
})

it('moves between frontline columns, preserves empty drop targets and keeps preferences while unlisted', async () => {
  const { wrapper, profile } = setup({ mode: 'frontline', order: [A, null, B, C] })
  await row(wrapper, 0).get('textarea').setValue('42')
  await row(wrapper, 0).get('.zero input').setValue(false)
  expect(row(wrapper, 0).findAll('button')).toHaveLength(1)
  expect(row(wrapper, 0).find('button[aria-label^="unlist "] svg[aria-hidden="true"]').exists()).toBe(true)
  await row(wrapper, 0).get('.item').trigger('keydown', { key:'ArrowDown', altKey:true })
  expect(profile.order).toEqual([null, A, B, C])
  expect(document.activeElement).toBe(row(wrapper, 1).get('.item').element)
  await grip(wrapper, 1).trigger('dragstart')
  await wrapper.get('.empty-group').trigger('drop')
  expect(profile.order).toEqual([A, null, B, C])
  await control(wrapper, `unlist ${A}`).trigger('click')
  expect(document.activeElement).toBe(row(wrapper, 1).get('.item').element)
  const tile = wrapper.get(`.unlisted-rows [data-code="${A}"]`)
  await tile.get('.grip').trigger('dragstart')
  await dropAt(row(wrapper, 1), { clientY: 90 })
  expect(profile.order).toEqual([null, B, A, C])
  expect(row(wrapper, 2).get('textarea').element.value).toBe('42')
  expect(row(wrapper, 2).get('.zero input').element.checked).toBe(false)
  await grip(wrapper, 2).trigger('dragstart')
  await wrapper.get('.unlisted-rows').trigger('drop')
  expect(profile.order).toEqual([null, B, C])
})

it('shows medic armor and display zero without a frontline search field', () => {
  const { wrapper } = setup({ mode: 'frontline', order: ['ArmourMedicUniformW', 'ArmourMedicUniformC'] })
  expect(wrapper.find('input[type="search"]').exists()).toBe(false)
  for (const index of [0, 1]) {
    expect(row(wrapper, index).get('.name').text()).toBe('medic armor')
    expect(row(wrapper, index).get('.zero').text()).toBe('display zero')
  }
})
