// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { damageModel } from '../game-data.mjs'
import { shallowMount } from '@vue/test-utils'
import ItemDetail from './ItemDetail.vue'

describe('projectile impact table', () => {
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
