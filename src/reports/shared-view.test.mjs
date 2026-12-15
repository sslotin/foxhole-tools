// @vitest-environment happy-dom
import { afterEach, expect, it } from 'vitest'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import ReportWorkspace from './ReportWorkspace.vue'
import { PROFILE_KEY } from './profiles.mjs'
import { able, scan, select, button, shirtQuantity, shirtSlider } from './workspace-fixture.mjs'
import { validShare } from '../../netlify/functions/_shared/validation.mjs'

enableAutoUnmount(afterEach)
afterEach(() => localStorage.clear())
function snapshot(view) {
  const data = JSON.parse(JSON.stringify(view.vm.shareView()))
  expect(validShare({ mode:view.props('mode'), data })).toBe(true)
  return data
}

it('reopens the actual frontline comparison and re-shares only selected scans, even with matching local history', async () => {
  const scans = [scan('target', {offset:1}), scan('reference', {subhex:'Mercy', counts:{RifleW:12}}),
    scan('newer', {offset:2, counts:{RifleW:7777}})]
  const mode = 'frontline'
  const sender = mount(ReportWorkspace, {props:{ mode, scans, currentId:'target' }})
  await select(sender, 'reference', true)
  await shirtSlider(sender).setValue(550)
  const data = snapshot(sender)
  expect(data.profile.targetShirts).toBe(550)
  expect(data.targets[0].latestAt).toBe(scans[2].savedAt)
  expect(JSON.stringify(data)).not.toMatch(/7777|private raw data/)
  const inventory = sender.get('.inventory-report').text()
  sender.unmount()

  const original = JSON.stringify({frontline:{faction:'colonial'}})
  localStorage.setItem(PROFILE_KEY, original)
  const local = scan('shared:0', {offset:3,counts:{RifleW:1111}})
  const recipient = mount(ReportWorkspace, {props:{mode, scans:[local], currentId:local.id, snapshot:data}})
  expect(recipient.get('.inventory-report').text()).toBe(inventory)
  expect(recipient.findAll('.shared-scans .time-box')).toHaveLength(2)
  expect(recipient.findAll('.time-box')).toHaveLength(3)
  expect(snapshot(recipient)).toEqual(data)
  await shirtSlider(recipient).setValue(650)
  expect(snapshot(recipient).profile.targetShirts).toBe(650)
  expect(data.profile.targetShirts).toBe(550)
  await select(recipient,'local:shared:0')
  expect(snapshot(recipient).sources).toEqual([])
  await select(recipient,'shared:0',true)
  expect(snapshot(recipient).sources[0].items).toEqual(data.targets[0].items)
  await recipient.get('.fork').trigger('click')
  await recipient.get('[aria-label="profile name"]').setValue('night shift')
  const editable = snapshot(recipient)
  expect(editable).toMatchObject({ editing:true, profileName:'night shift' })
  recipient.unmount()
  expect(recipient.emitted('suspend')).toBeUndefined()
  const next = mount(ReportWorkspace, {props:{ mode, snapshot:editable }})
  expect(next.get('[aria-label="profile name"]').element.value).toBe('night shift')
  expect(snapshot(next)).toEqual(editable)
  expect(localStorage.getItem(PROFILE_KEY)).toBe(original)
})

it('preserves ordered midline roles, planner controls and both empty and edited shopping lists', async () => {
  const mode = 'midline'
  const scans = ['Public','Blue','Gold','Other'].map(name => scan(name, {midline:true, name, scope:able}))
  const sender = mount(ReportWorkspace, {props:{ mode, scans, currentId:'Public' }})
  await select(sender, 'Gold')
  await select(sender, 'Blue', true)
  expect(snapshot(sender).shoppingList).toEqual({})
  await sender.get('.faction').trigger('click')
  await button(sender,'empty').trigger('click')
  await button(sender,'filtered').trigger('click')
  await sender.get('[aria-label="Shirt crate target"]').setValue(130)
  await shirtQuantity(sender).setValue('7')
  await button(sender,'transfer').trigger('click')
  const data = snapshot(sender)
  expect(data.targets.map(site => site.stockpileName)).toEqual(['Public','Gold'])
  expect(data.sources[0].stockpileName).toBe('Blue')
  expect(data).toMatchObject({ transfer:true, profile:{ warden:false, targetShirtCrates:130 } })
  const text = sender.get('.stockpile-report').text()
  sender.unmount()
  localStorage.clear()
  const next = mount(ReportWorkspace, {props:{ mode, scans, snapshot:data }})
  expect(next.get('.stockpile-report').text()).toBe(text)
  expect(shirtQuantity(next).element.value).toBe('7')
  expect(snapshot(next)).toEqual(data)
  await shirtQuantity(next).setValue('8')
  await button(next,'transfer').trigger('click')
  await select(next,'local:Other',true)
  const edited = snapshot(next)
  expect(edited.sources.map(site => site.stockpileName)).toEqual(['Blue','Other'])
  expect(edited).toMatchObject({ transfer:false, shoppingList:{SoldierSupplies:8} })
  expect(data.shoppingList.SoldierSupplies).toBe(7)
  expect(localStorage.length).toBe(0)
})
