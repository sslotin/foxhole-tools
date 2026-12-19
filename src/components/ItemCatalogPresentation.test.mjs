// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import { metadata } from '../game-data.mjs'
import ItemDetail from './ItemDetail.vue'
import ItemTooltipCard from './ItemTooltipCard.vue'

describe('reviewable catalog designs', () => {
  it('switches detail presentation without hiding the subject’s sections', async () => {
    const w = mount(ItemDetail, { props: { codeName: 'FacilityPipe' } })
    const sections = () => w.findAll('[data-section]').map(n => n.attributes('data-section'))
    const original = sections()
    expect(w.attributes('data-design')).toBe('compact')
    expect(w.get('h2').text()).toBe(metadata.FacilityPipe.displayName)
    expect(w.get('dl[aria-label="Quick facts"]').text()).toContain('1 × Pipe')
    await w.setProps({ design: 'technical' })
    expect(w.get('table[aria-label="Quick facts"] th').text()).toBe('Build cost')
    expect(sections()).toEqual(original)
    await w.setProps({ design: 'editorial' })
    expect(w.get('.overview .eyebrow').text()).toBe('At a glance')
    expect(w.get('.overview .editorial').exists()).toBe(true)
    expect(sections()).toEqual(original)
    w.unmount()
  })

  it('provides unique, in-page jump targets and keeps the selected tier in sync', async () => {
    const codeName = 'WallSplineT'
    const props = { codeName }
    const pair = mount({ render: () => h('div', [h(ItemDetail, props), h(ItemDetail, props)]) }, { attachTo: document.body })
    const [w, other] = pair.findAllComponents(ItemDetail)
    const links = w.findAll('nav a')
    expect(links.length).toBeGreaterThan(1)
    for (const link of links) {
      expect(link.text()).not.toBe('')
      const selector = link.attributes('href')
      expect(w.find(selector).exists()).toBe(true)
      expect(other.find(selector).exists()).toBe(false)
    }
    const link = links.at(-1)
    await link.trigger('click')
    expect(document.activeElement).toBe(w.get(link.attributes('href')).element)
    const second = metadata[codeName].familyMembers[1]
    const before = w.get('.overview').text()
    await w.get('.tier-choice select').setValue(second)
    expect(w.get('.overview').text()).not.toBe(before)
    expect(w.get('.tier-choice select').element.value).toBe(second)
    expect(w.get('[data-section="resistances"]').exists()).toBe(true)
    pair.unmount()
  })

  it('keeps tier hit counts in one table with damage type groups and scoped headers', () => {
    const w = mount(ItemDetail, { props: { codeName: 'WallSplineT', design: 'technical' } })
    const table = w.get('table[aria-label="Resistances and hit counts"]')
    const tiers = table.findAll('thead th[scope="col"]')
    expect(tiers.map(tier => tier.text().split(' ')[0])).toEqual(['T1', 'T2', 'T3'])
    for (const group of table.findAll('tbody')) {
      expect(group.get('th[scope="rowgroup"]').attributes('colspan')).toBe('4')
      for (const row of group.findAll('.ammo-row')) {
        expect(row.get('th[scope="row"]').text()).not.toBe('')
        expect(row.findAll('td').length).toBe(tiers.length)
      }
    }
    w.unmount()
  })

  it('shows native descriptions, crate sizes and production orders without unrelated ingredient uses', async () => {
    const w = mount(ItemTooltipCard, { props: { code: 'ArmourMedicUniformC' } })
    const rows = () => w.findAll('.card-recipe').map(row => [row.get('.station').text(),
      ...row.findAll('.material').map(m => [m.get('img').attributes('alt'), m.text()])])
    expect(w.get('.card-excerpt').text()).toBe(metadata.ArmourMedicUniformC.description.trim())
    expect(w.get('.card-kind').text()).toContain('5 per crate')
    expect(rows()).toEqual([
      ['Infantry Kit Factory', ['Construction Materials', '110'], ['Medicus Apron', '10 crates']],
      ['Factory', ['Basic Materials', '100'], ['Medicus Apron', '5']],
      ['MPF ×9', ['Basic Materials', '550'], ['Medicus Apron', '45']],
    ])
    await w.setProps({ code: 'ShippingContainer' })
    expect(w.get('.card-kind').text()).toContain('3 per crate')
    expect(rows()).toEqual([
      ['Construction Yard', ['Basic Materials', '100'], ['Shipping Container', '1']],
      ['MPF ×5', ['Basic Materials', '1,050'], ['Shipping Container', '15']],
    ])
    await w.setProps({ code: 'MediumTankC' })
    expect(w.get('.card-kind').text()).toContain('5 per crate')
    expect(rows().at(-1)[1]).toEqual(['Refined Materials', '1,416'])
    expect(rows().at(-1).at(-1)[1]).toBe('25')
    expect(w.get('.card-recipes').text()).not.toContain('≈')
    await w.setProps({ code: 'LandingCraftC' })
    expect(w.get('.card-kind').text()).toContain('3 per crate')
    expect(w.text()).not.toContain('MPF')
    await w.setProps({ code: 'Cloth' })
    expect(rows()).toEqual([['Refinery', ['Salvage', '2'], ['Basic Materials', '1']]])
    expect(w.text()).not.toContain('Crate size')
    await w.setProps({ code: 'Metal' })
    expect(w.find('.card-crate').exists()).toBe(false)
    expect(w.text()).not.toContain('Crate size')
    await w.setProps({ code: 'FacilityMaterials1' })
    expect(rows()).toHaveLength(6)
    expect(rows().find(([name]) => name === 'Metal Press')[2][1]).toBe('25 L')
    await w.setProps({ code: 'AircraftFighter2C' })
    expect(w.get('.card-excerpt').text()).toBe(metadata.AircraftFighter2C.description.trim())
    w.unmount()
  })

  it('renders only the card content, supports all designs and handles missing codes', async () => {
    const w = mount(ItemTooltipCard, { props: { code: 'RifleW' } })
    expect(w.attributes('data-design')).toBe('compact')
    expect(w.get('.card-kind').text()).toBe('Weapon · Warden · 20 per crate')
    expect(w.get('.card-title').text()).toBe(metadata.RifleW.displayName)
    expect(w.find('button, [role="tooltip"]').exists()).toBe(false)
    expect(w.get('.card-heading a').attributes()).toMatchObject({ href:'/data/RifleW', target:'_blank' })
    await w.setProps({ design: 'technical' })
    expect(w.get('.card-ammo').text()).toContain('7.62mm')
    expect(w.findAll('th[scope="row"]').map(n => n.text())).toEqual(['Magazine', 'Range'])
    await w.setProps({ design: 'editorial' })
    expect(w.get('.card-excerpt').text()).toBe(metadata.RifleW.description.trim())
    expect(w.get('.facts.editorial').exists()).toBe(true)
    await w.setProps({ code: 'missing' })
    expect(w.find('.item-tooltip-card').exists()).toBe(false)
    await w.setProps({ code: 'AircraftBomberCFrame', design: 'invalid' })
    expect(w.attributes('data-design')).toBe('compact')
    expect(w.get('.card-kind').text()).toBe('Aircraft frame · Colonial')
    expect(w.get('.card-link').attributes('href')).toBe('/data/AircraftBomberCFrame')
    expect(w.get('.facts').text()).toContain('Completed aircraft')
    expect(w.get('.facts').text()).not.toContain('Health')
    w.unmount()
  })
})
