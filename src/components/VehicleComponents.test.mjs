// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { expect, it, vi } from 'vitest';
import VehicleComponents from './VehicleComponents.vue';

vi.mock('../game-data.mjs', () => ({ metadata: { InstalledPart: { displayName: 'Standard engine' } } }));

it('summarizes ship rooms without exposing geometry or inventing missing stats', () => {
  const panel = mount(VehicleComponents, { props: { shipRooms: [
    { componentName: 'EngineRoom_GEN_VARIABLE', dynamic: { repairCost: 0, leakChance: 0.5 }, geometry: { hullThickness: 60 } },
  ] } });
  const row = panel.get('tbody [role="row"]');
  expect(row.get('[role="rowheader"]').text()).toBe('Engine Room');
  expect(row.findAll('[role="cell"]').map(cell => cell.text())).toEqual([
    'Repair cost 0', 'Large repair cost —', 'Base leak chance 50%',
  ]);
  expect(row.findAll('.mobile-label[aria-hidden="true"]').map(label => label.text()))
    .toEqual(panel.findAll('thead th').slice(1).map(header => header.text()));
  expect(panel.text()).not.toContain('60');
  expect(panel.text()).not.toContain('Aircraft parts');
});

it('shows per-slot stats, links the required part, and labels surfaces as simulation inputs', async () => {
  const panel = mount(VehicleComponents, { props: { aircraftComponents: {
    slots: [{ componentName: 'Engine0', displayName: 'Engine (left)', basePartCodeName: 'InstalledPart', dynamic: { health: 1800, damagedThreshold: 0.6 } }],
    surfaces: [{ index: 0, profile: { positiveStallAngle: 25 } }],
  } } });
  const row = panel.get('tbody [role="row"]');
  expect(row.get('[role="rowheader"]').text()).toBe('Engine (left)');
  expect(row.findAll('[role="cell"]').map(cell => cell.text())).toEqual([
    'Part requiredStandard engine', 'HP 1,800', 'Damage threshold 60%', 'Repair cost —',
  ]);
  expect(panel.text()).toContain('simulation inputs');
  expect(panel.text()).not.toContain('25');
  await panel.get('button').trigger('click');
  expect(panel.emitted('select')).toEqual([['InstalledPart']]);
});

it('keeps surface-only aircraft distinct from a missing data panel', () => {
  const panel = mount(VehicleComponents, { props: { aircraftComponents: { slots: [], surfaces: [{ index: 0 }] } } });
  expect(panel.text()).toContain('No replaceable part slots are documented');
  expect(panel.find('table').exists()).toBe(false);
  expect(mount(VehicleComponents).find('section').exists()).toBe(false);
});
