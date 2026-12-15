// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { computed, reactive } from 'vue'
import { afterEach, expect, it } from 'vitest'
import MidlineSettingsRow from './MidlineSettingsRow.vue'

enableAutoUnmount(afterEach)

function setup(props, shoppingList = {}) {
  const profile = reactive({ targets: {} })
  const settings = { hiddenCrates: ['Bandages'], display: { stockpile: { exclude: ['Bandages'] } } }
  const row = mount(MidlineSettingsRow, {
    attachTo: document.body, props: { code: 'Bandages', profile, ...props },
    global: { provide: {
      shoppingList, settings, sourceStockpile: { Bandages: { countTotal: 7 } }, targetStockpile: { Bandages: { countTotal: 11 } },
      targets: computed(() => ({ Bandages: profile.targets.Bandages ?? 14 })),
    } },
  })
  return { row, profile, shoppingList, settings }
}

it('previews hidden crates with the actual plan, without editing it or toggling a filter', async () => {
  const { row, profile, shoppingList, settings } = setup({ expanded: true }, { Bandages: 9 })
  const line = row.get('.line.meds')
  expect(line.attributes('draggable')).toBe('true')
  expect(line.find('[data-item-code]').exists()).toBe(false)
  expect(line.get('.source-count .needed').text()).toBe('+ 2')
  expect(line.get('.target-count .total').text()).toBe('11')
  expect(line.get('input').element.disabled).toBe(true)
  expect(line.get('input').element.value).toBe('9')
  await line.get('.name').trigger('click')
  expect(settings.hiddenCrates).toEqual(['Bandages'])
  expect(row.find('.line + *').exists()).toBe(false)
  const field = line.get('.target-count [aria-label="Bandages crate target"]')
  expect(field.isVisible()).toBe(true)
  expect(field.element.placeholder).toBe('14')
  field.element.focus()
  await field.setValue('0')
  expect(profile.targets.Bandages).toBe(0)
  await field.setValue('')
  expect(profile.targets).toEqual({})
  expect(line.get('.target-count .target').text()).toBe('/ 14')
  await field.trigger('wheel')
  expect(document.activeElement).not.toBe(field.element)
  expect(shoppingList).toEqual({ Bandages: 9 })
  await row.setProps({ expanded: false })
  expect(field.isVisible()).toBe(false)
  expect(line.get('.target-count .total').text()).toBe('11')
})

it('keeps unlisted rows drag-only for pointers and accepts keyboard listing without creating plan entries', async () => {
  const { row, shoppingList } = setup({ unlisted: true })
  expect(row.find('.crate-target').exists()).toBe(false)
  await row.trigger('mouseenter')
  const line = row.get('.line')
  line.element.focus()
  await line.trigger('click')
  expect(row.emitted('expand')).toBeUndefined()
  expect(row.emitted('list')).toBeUndefined()
  await line.get('.grip').trigger('dragstart')
  expect(row.emitted('drag-item')[0][0].type).toBe('dragstart')
  await line.trigger('keydown', { key: 'Enter' })
  expect(row.emitted('list')).toHaveLength(1)
  expect(shoppingList).toEqual({})
})
