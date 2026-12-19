// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { metadata, recipes } from '../game-data.mjs'
import { articleType, detailLayout, ammoUsers, otherUses } from './detail-layout.mjs'
import { formatEntry } from './metadata-format.js'
import { articleRows } from './article-rows.mjs'
import ItemDetail from './ItemDetail.vue'

const type = code => articleType(metadata[code], recipes.facilities[code])
describe('wiki-style detail pages', () => {
  it('uses the purpose of the page, not the package folder or its storage profile', () => {
    for (const [k,v] of Object.entries({ BattleTankAAAmmo: 'Ammunition', AircraftPartLargeEngineWreckedW: 'Aircraft part',
      SoldierUniformW: 'Uniform', RifleW: 'Weapon', Radio: 'Equipment', RifleAmmo: 'Ammunition', Cloth: 'Material or supply',
      AircraftScoutW: 'Aircraft', TrainEngine: 'Rail vehicle', LargeShipSubmarineW: 'Ship', FacilityRefinery1: 'Facility',
      RifleAIT1: 'Bunker or trench', AircraftBomberWFrame: 'Aircraft frame' })) expect(type(k), k).toBe(v)
  })
  it('routes every formatted row exactly once and only shows populated sections', () => {
    for (const [code,v] of Object.entries(metadata)) {
      const rows = [...formatEntry(code,v).rows, ...articleRows(v)]
      const { sections } = detailLayout(v,type(code),rows)
      const shown = sections.flatMap(s=>s.rows)
      expect(shown.length,code).toBe(rows.length)
      expect(new Set(shown).size,code).toBe(rows.length)
      expect(sections.every(s=>s.rows.length && s.title),code).toBe(true)
    }
  })
  it('shows compatible ammo users and material/part uses only via explicit links', () => {
    const users = ammoUsers(metadata).get('RifleAmmo').map(v=>v.code)
    expect(users).toContain('RifleW'); expect(users).not.toContain('RifleAmmo')
    const uses = otherUses(metadata,recipes.factory)
    expect(uses.get('Cloth').find(x=>x.label==='Factory production').items.some(x=>x.code==='RifleW')).toBe(true)
    expect(uses.get('AircraftPartLargeEngineW').some(x=>x.label==='Fitted to aircraft')).toBe(true)
  })
  it('puts core vehicle sections first and folds the hit model at the end', async () => {
    const w=mount(ItemDetail,{props:{codeName:'BattleTankATC'},global:{stubs:{ProductionBox:true}}})
    const ids=w.findAll('section[data-section]').map(s=>s.attributes('data-section'))
    expect(ids.slice(0,5)).toEqual(['information','crew','armament','inventory','mobility'])
    expect(w.get('[data-section=armament]').text()).toContain('6 s external reload')
    expect(w.get('details[data-section=resistances]').element.open).toBe(false)
    expect(w.findAll('nav a').at(-1).attributes('href')).toMatch(/-resistances$/)
    for (const codeName of ['BattleTankATC','FacilityPipe','WallSplineT']) {
      await w.setProps({codeName,design:'technical'})
      expect(w.get('.article-sections > :last-child [data-section=resistances]').exists()).toBe(true)
      expect(w.find('pre').exists()).toBe(false)
      expect(w.text()).not.toContain('Raw metadata')
    }
    await w.setProps({codeName:'RifleAmmo'})
    expect(w.find('[data-section=crew]').exists()).toBe(false)
    await w.get('[data-section=usage] a[href="/data/RifleW"]').trigger('click')
    expect(w.emitted('select').at(-1)).toEqual(['RifleW'])
  })
  it('recomputes the article for the selected tier', async () => {
    const w=mount(ItemDetail,{props:{codeName:'RifleAIT'},global:{stubs:{ProductionBox:true}}})
    await w.get('select').setValue('RifleAIT3')
    expect(w.get('[data-section=construction]').text()).toContain('18 h')
    expect(w.get('[data-section=protection]').text()).toContain(`${metadata.RifleAIT3.maxHealth} HP`)
  })
})
