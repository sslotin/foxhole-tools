// @vitest-environment happy-dom
import { mount, enableAutoUnmount } from '@vue/test-utils'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'
import { afterEach, expect, it } from 'vitest'
import InventoryReport from './InventoryReport.vue'
import { defaultProfile, normalizeProfile } from '../reports/profiles.mjs'
import { getTarget } from './items.js'
import StockpileReport from './StockpileReport.vue'
import Submissions from './Submissions.vue'
import { defaultSettings, resetMode, setRowPreference } from './report-settings.mjs'

function report(counts) {
  return {
    subhex: 'Example', stockpileType: 'Town Base', stockpileName: 'Public',
    items: Object.fromEntries(Object.entries(counts).map(([code, count]) => [code, { count }])),
  }
}

function mountReport(mode, reports, settings, referenceReport) {
  const inventory = mode === 'frontline';
  const view = defineComponent(() => () => [
    h(Submissions),
    inventory ? h(InventoryReport, { activeReport: reports[0], referenceReport }) : h(StockpileReport),
  ]);
  return mount(view, { global: {
    provide: {
      settings, isInventory: ref(inventory), errorMessage: ref(),
      submissions: ref(reports.map(report => ({ report, time: new Date() }))),
      targetStockpiles: ref(inventory ? [0] : [1]),
      sourceStockpiles: ref(inventory ? [] : [0]),
    },
    stubs: { Timer: true },
  } });
}

enableAutoUnmount(afterEach);
const item = name => `[data-item-code="${name}"]`;
const row = (wrapper, name) => wrapper.get(item(name)).element.parentElement;
const total = (wrapper, type) => parseInt(wrapper.get(`.totals .${type}`).text());

it('keeps the original frontline groups, target slider and faction defaults unless a profile overrides zero display', async () => {
  const profile = reactive(defaultProfile('frontline'))
  const wrapper = mount(InventoryReport, {
    props: { profile, activeReport: report({ SoldierSupplies: 130 }) },
    global: { provide: { settings: profile } },
  })
  expect(wrapper.findAll('.section')).toHaveLength(16)
  expect(row(wrapper, 'Cloth').parentElement).toBe(row(wrapper, 'SoldierSupplies').parentElement)
  expect(wrapper.find(item('MedicUniformW')).exists()).toBe(true)
  expect(wrapper.find(item('MedicUniformC')).exists()).toBe(false)
  await wrapper.get('input[type="range"]').setValue('450')
  expect(profile.targetShirts).toBe(450)
  expect(row(wrapper, 'Cloth').querySelector('.target').textContent).toContain('4500')
  profile.zero.Cloth = false
  profile.zero.MedicUniformC = true
  await nextTick()
  expect(wrapper.find(item('Cloth')).exists()).toBe(false)
  // Even an explicit display-at-zero preference cannot re-list an item.
  expect(wrapper.find(item('MedicUniformC')).exists()).toBe(false)
  profile.order.push('MedicUniformC')
  await nextTick()
  expect(wrapper.find(item('MedicUniformC')).exists()).toBe(true)
})

it('reevaluates compiled formulas on the shirt slider and refreshes valid and invalid edits', async () => {
  const profile = reactive(defaultProfile('frontline'))
  profile.order = ['SoldierSupplies', 'Cloth', 'Bandages']
  const text = 'targetShirts / 10 + counts.RifleW'
  let reads = 0
  profile.formulas = { get Cloth() { reads++; return text }, Bandages: text }
  const wrapper = mount(InventoryReport, {
    props: { profile, activeReport: report({ RifleW: 3 }) }, global: { provide: { settings: profile } },
  })
  const target = code => row(wrapper, code).querySelector('.target')?.textContent.trim()
  expect(target('Cloth')).toBe('/ 23')
  reads = 0
  await wrapper.get('input[type="range"]').setValue('450')
  expect(reads).toBe(0)
  expect(target('Cloth')).toBe('/ 48')
  expect(target('Bandages')).toBe('/ 48')
  profile.formulas = { Cloth: '1 / 0', Bandages: 'unknown()' }
  await nextTick()
  expect(target('Cloth')).toBeUndefined()
  expect(target('Bandages')).toBeUndefined()
  profile.formulas.Cloth = '4'
  await nextTick()
  expect(target('Cloth')).toBe('/ 4')
})

it.each([true, false])('shows ordinary hammers above wrenches in the second default column (warden: %s)', warden => {
  const profile = defaultProfile('frontline', { warden })
  const wrapper = mount(InventoryReport, {
    props: { profile, activeReport: report({ WorkHammer: 37, SledgeHammer: 7, WorkWrench: 5 }) },
    global: { provide: { settings: profile } },
  })
  const tools = wrapper.findAll('.section')[1]
  expect(tools.get('.column-stat').text()).toBe('37 hammers')
  expect(tools.find(item('WorkWrench')).exists()).toBe(true)
})

it.each([true, false])('lists mines and faction additions without targets only when stocked (warden: %s)', warden => {
  const profile = defaultProfile('frontline', { ...defaultSettings(), warden })
  const afterSmoke = warden ? ['ATRPGUtilityW', 'ATRocketAmmo'] : ['ATRPGShortC']
  const afterMortars = warden ? ['MortarAT', 'MortarAmmoAT'] : []
  for (const [anchor, codes] of [['SmokeGrenade', afterSmoke], ['MortarAmmoFlame', afterMortars]]) {
    const start = profile.order.indexOf(anchor) + 1
    expect(profile.order.slice(start, start + codes.length + 1)).toEqual([...codes, null])
  }
  const labels = {
    TankMine: 'AT mine', InfantryMine: 'AP mine',
    ...(warden ? { ATRPGUtilityW: 'bastard', ATRocketAmmo: 'arrow', MortarAT: 'manticore', MortarAmmoAT: 'ember' } : { ATRPGShortC: 'zeus' }),
  }
  const render = counts => mount(InventoryReport, {
    props: { profile, activeReport: report(counts) }, global: { provide: { settings: profile } },
  })
  const empty = render({})
  const stocked = render(Object.fromEntries(Object.keys(labels).map(code => [code, 2])))
  for (const [code, label] of Object.entries(labels)) {
    expect(empty.find(item(code)).exists()).toBe(false)
    expect(stocked.get(item(code)).text()).toBe(label)
    expect(row(stocked, code).querySelector('.target')).toBeNull()
  }
})

it('keeps saved frontline overrides and midline mine scaling', () => {
  const saved = { order: ['InfantryMine', 'TankMine'], zero: { TankMine: true }, formulas: { InfantryMine: '7' } }
  expect(normalizeProfile('frontline', saved)).toMatchObject(saved)
  for (const code of saved.order) expect(getTarget(code, defaultSettings(), 'midline')).toBe(6)
})

it('uses the active scan and display-zero preference for visibility, not the reference delta', async () => {
  const profile = reactive(defaultProfile('frontline'))
  profile.zero.Cloth = false
  const wrapper = mount(InventoryReport, {
    props: { profile, activeReport: report({ Cloth: 0, RifleW: 2 }), referenceReport: report({ Cloth: 1, RifleC: 1, RifleW: 3 }) },
    global: { provide: { settings: profile } },
  })
  expect(wrapper.find(item('Cloth')).exists()).toBe(false)
  expect(wrapper.find(item('RifleC')).exists()).toBe(false)
  expect(row(wrapper, 'RifleW').querySelector('.change').textContent).toBe('−1')
  profile.zero.Cloth = true
  await nextTick()
  expect(row(wrapper, 'Cloth').querySelector('.change').textContent).toBe('−1')
})

it('pins ungrouped frontline rows with CSV counts, while preserving default groups and mode isolation', async () => {
  const settings = reactive(defaultSettings());
  const wrapper = mountReport('frontline', [report({ SoldierSupplies: 200, RifleW: 20, Diesel: 3, PilotUniformC: 4 })], settings, report({ Diesel: 1 }));
  expect(wrapper.find(item('Diesel')).exists()).toBe(false);
  expect(wrapper.get('.crate-count').text()).toBe('21c');

  setRowPreference(settings, 'stockpile', 'SoldierSupplies', 'hide');
  setRowPreference(settings, 'frontline', 'SoldierSupplies', 'show');
  setRowPreference(settings, 'frontline', 'Diesel', 'show');
  setRowPreference(settings, 'frontline', 'PilotUniformC', 'show');
  setRowPreference(settings, 'frontline', 'WorkHammer', 'show');
  setRowPreference(settings, 'frontline', 'RifleW', 'hide');
  await nextTick();
  expect(wrapper.findAll(item('SoldierSupplies'))).toHaveLength(1);
  expect(wrapper.find(item('RifleW')).exists()).toBe(false);
  expect(wrapper.get(item('Diesel')).text()).toBe('Diesel');
  expect(wrapper.get(item('Diesel')).attributes('tabindex')).toBe('0');
  expect(row(wrapper, 'Diesel').querySelector('.count').textContent.trim()).toBe('3');
  expect(row(wrapper, 'Diesel').querySelector('.change').textContent).toBe('+2');
  expect(wrapper.get(item('PilotUniformC')).classes()).toContain('collie');
  expect(row(wrapper, 'WorkHammer').querySelector('.count').textContent.trim()).toBe('0');
  expect(wrapper.get('.crate-count').text()).toBe('27c');

  settings.configure = true;
  await nextTick();
  expect(wrapper.find(item('RifleW')).exists()).toBe(false);
  resetMode(settings, 'frontline');
  await nextTick();
  expect(wrapper.find(item('RifleW')).exists()).toBe(true);
  expect(wrapper.find(item('Diesel')).exists()).toBe(false);
  expect(settings.display.stockpile.exclude).toEqual(['SoldierSupplies']);
});

it('pins genuine crates and loose/crated shippables once, honoring filters and planner totals', async () => {
  const settings = reactive(defaultSettings());
  settings.targetShirtCrates = 200;
  const wrapper = mountReport('stockpile', [report({
    'SoldierSupplies-crated': 20, 'RifleW-crated': 5, 'BannerTW-crated': 2,
    'BattleTankAAAmmo-crated': 4, 'PilotUniformC-crated': 5,
  }), report({ 'SoldierSupplies-crated': 2, TruckW: 2, 'TruckW-crated': 1 })], settings);
  expect(wrapper.find(item('BattleTankAAAmmo')).exists()).toBe(false);
  expect(wrapper.find(item('PilotUniformC')).exists()).toBe(false);
  expect(wrapper.findAll(item('BannerTW'))).toHaveLength(1);
  expect(total(wrapper, 'source-count')).toBe(27);

  for (const name of ['BattleTankAAAmmo', 'PilotUniformC', 'TruckW', 'MediumTankC']) {
    setRowPreference(settings, 'stockpile', name, 'show');
  }
  setRowPreference(settings, 'stockpile', 'RifleW', 'hide');
  await nextTick();
  expect(wrapper.find(item('RifleW')).exists()).toBe(false);
  expect(wrapper.findAll(item('TruckW'))).toHaveLength(1);
  expect(row(wrapper, 'TruckW').querySelector('.target-count').textContent).toBe('5');
  expect(wrapper.get(item('MediumTankC')).attributes('tabindex')).toBe('0');
  expect(row(wrapper, 'BattleTankAAAmmo').querySelector('.source-count .total').textContent).toBe('4');
  expect(total(wrapper, 'source-count')).toBe(31);
  expect(wrapper.findAll('.crate-count').map(el => el.text())).toEqual(['31c', '2c']);

  await wrapper.get('.autofill-button input').trigger('click');
  expect(total(wrapper, 'needed')).toBe(20);
  expect(row(wrapper, 'BattleTankAAAmmo').querySelector('input').value).toBe('0');
  expect(row(wrapper, 'PilotUniformC').querySelector('input').value).toBe('0');
  row(wrapper, 'BattleTankAAAmmo').querySelector('.increase').click();
  await nextTick();
  expect(total(wrapper, 'needed')).toBe(21);
  await wrapper.get(item('BattleTankAAAmmo')).trigger('keydown.enter');
  expect(row(wrapper, 'BattleTankAAAmmo').classList.contains('dimmed')).toBe(true);
  expect(total(wrapper, 'needed')).toBe(20);
  expect(total(wrapper, 'source-count')).toBe(27);
  expect(wrapper.findAll('.crate-count').map(el => el.text())).toEqual(['27c', '2c']);

  setRowPreference(settings, 'stockpile', 'SoldierSupplies', 'hide');
  setRowPreference(settings, 'stockpile', 'TruckW', 'hide');
  settings.configure = true;
  await nextTick();
  expect(wrapper.find(item('TruckW')).exists()).toBe(false);
  expect(wrapper.find(item('SoldierSupplies')).exists()).toBe(false);
  expect(total(wrapper, 'needed')).toBe(0);
  resetMode(settings, 'stockpile');
  await nextTick();
  expect(total(wrapper, 'needed')).toBe(20);
  expect(wrapper.find(item('TruckW')).exists()).toBe(true);
  expect(wrapper.find(item('MediumTankC')).exists()).toBe(false);
});
