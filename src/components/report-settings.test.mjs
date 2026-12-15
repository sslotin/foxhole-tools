// @vitest-environment happy-dom
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { reactive } from 'vue'
import ReportDisplaySettings from './ReportDisplaySettings.vue'
import { defaultSettings, loadSettings, mergePlannerSettings, normalizeSettings, setRowPreference, rowPreference } from './report-settings.mjs'

describe('report settings', () => {
  it('hydrates older settings and tolerates corrupted storage without sharing defaults', () => {
    const old = loadSettings({ getItem: () => JSON.stringify({ version: 2, warden: false, hiddenCrates: ['Cloth'], targetShirtCrates: '8' }) })
    expect(old).toMatchObject({ warden: false, hiddenCrates: ['Cloth'], targetShirtCrates: 8, display: defaultSettings().display })
    for (const raw of ['{', 'null', '{"version":1}']) expect(loadSettings({ getItem: () => raw })).toEqual(defaultSettings())
    old.hiddenItems.push('Cloth'); expect(defaultSettings().hiddenItems).toEqual([])
  })
  it('drops invalid overrides, keeps modes separate, and round-trips stockpile state', () => {
    const s = defaultSettings(); setRowPreference(s, 'frontline', 'Cloth', 'hide'); setRowPreference(s, 'stockpile', 'Cloth', 'show')
    setRowPreference(s, 'frontline', 'FreighterLight', 'show'); expect(rowPreference(s, 'frontline','FreighterLight')).toBe('auto')
    expect(normalizeSettings(JSON.parse(JSON.stringify(s)))).toEqual(s)
    const r = mergePlannerSettings(s, { hiddenItems: [], display: { frontline: {}, stockpile: { include: ['Cloth','bogus'], exclude: ['Cloth'] } } })
    expect(rowPreference(r, 'stockpile', 'Cloth')).toBe('hide'); expect(r.display.stockpile.include).toEqual([])
    expect(r.display.frontline).toEqual(s.display.frontline)
  })
  it('lets the user find and hide a row, restore that list, or confirm a reset of both modes', async () => {
    const settings = reactive(defaultSettings()); settings.warden = false; setRowPreference(settings,'stockpile','Cloth','hide')
    const w = mount(ReportDisplaySettings,{ props:{mode:'frontline'},global:{provide:{settings}} })
    const details = w.get('details'); details.element.open = true; await details.trigger('toggle')
    await w.get('input[type="search"]').setValue('Basic Materials'); const select=w.get('select')
    await select.setValue('hide'); expect(rowPreference(settings,'frontline','Cloth')).toBe('hide')
    const button = text => w.findAll('button').find(b => b.text().startsWith(text))
    await button('Reset this list').trigger('click'); expect(rowPreference(settings,'frontline','Cloth')).toBe('auto'); expect(settings.warden).toBe(false)
    await button('Reset all').trigger('click'); await button('Cancel').trigger('click'); expect(settings.display.stockpile.exclude).toEqual(['Cloth'])
    await button('Reset all').trigger('click'); await button('Yes, reset').trigger('click'); expect(settings).toEqual(defaultSettings()); w.unmount()
  })
})
