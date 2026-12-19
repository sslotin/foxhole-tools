// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { damageModel } from '../game-data.mjs'
import { shallowMount } from '@vue/test-utils'
import ItemDetail from './ItemDetail.vue'

describe('projectile impact table', () => {
  it('keeps tier gaps, sibling sections and native row order through family scenarios', async () => {
    const w = shallowMount(ItemDetail, { props: { codeName: 'WallSplineT', design: 'technical' } })
    const rows = () => w.findAll('.ammo-row')
    const order = () => rows().map(row => row.get('.alabel').text())
    const mammon = () => rows().find(row => row.get('.alabel').text() === 'Mammon 91-b')
    const counts = () => mammon().findAll('.kval').map(cell => cell.text())
    const nativeOrder = order()
    const original = counts()
    expect(original).toEqual(['3', '7', '–'])
    const overview = w.getComponent({ name: 'CatalogFacts' }).props('facts')
    await w.get('.blast-model select').setValue('HEGrenade')
    await w.get('.blast-model input').setValue('175')
    expect(counts()).toEqual(['–', '–', '–'])
    expect(w.getComponent({ name: 'CatalogFacts' }).props('facts')).toBe(overview)
    expect(w.findAll('.modeled')).toHaveLength(1)
    await w.get('.tier-choice select').setValue('WallSplineT2')
    expect(counts()).toEqual(['–', '–', '–'])
    await w.setProps({ design: 'compact' })
    expect(w.get('details[data-section="resistances"] .modeled').text()).toContain('Mammon 91-b')
    await w.get('.blast-model input').setValue('')
    expect(counts()).toEqual(original)
    expect(order()).toEqual(nativeOrder)
    expect(w.find('.modeled').exists()).toBe(false)
    await w.setProps({ codeName: 'FacilityPipe' })
    expect(w.get('.blast-model select').element.value).toBe('')
    expect(counts()).toEqual(['3'])
    w.unmount()
  })

  it('distinguishes the modeled direct impact from the nominal blast center', async () => {
    const w = shallowMount(ItemDetail, { props: { codeName: 'FacilityPipe' } })
    const mammon = () => w.findAll('.ammo-row').find(r => r.find('.alabel').text() === 'Mammon 91-b')
    const count = () => mammon().find('.kval').text()
    const direct = !!damageModel.blastPayloads.HEGrenade?.impact?.automatic
    expect(count()).toBe(direct ? '3' : '2')
    expect(mammon().find('abbr').exists()).toBe(direct)
    if (!direct) {
      expect(w.find('.blast-model').exists()).toBe(false)
      w.unmount()
      return
    }
    await w.find('.blast-model select').setValue('HEGrenade')
    const cm = w.find('.blast-model input')
    expect(Number(cm.element.value)).toBe(8)
    await cm.setValue('0')
    expect(count()).toBe('2')
    await cm.setValue('175') // at the outer radius no HP is removed
    expect(count()).toBe('–')
    await cm.setValue('')
    expect(count()).toBe('3')
    w.unmount()
  })
})
