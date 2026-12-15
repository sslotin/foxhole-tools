// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { settingsDrag } from './settings-order.mjs'

const page = document.documentElement
let scope
function layout(node, height, scrollHeight, top = 0) {
  vi.spyOn(node, 'clientHeight', 'get').mockReturnValue(height)
  vi.spyOn(node, 'scrollHeight', 'get').mockReturnValue(scrollHeight)
  node.scrollBy = ({ top: dy }) => { node.scrollTop = Math.max(0, Math.min(scrollHeight - height, node.scrollTop + dy)) }
  vi.spyOn(node, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, top, 400, height))
}
function setup() {
  const root = document.body.appendChild(document.createElement('main'))
  const row = root.appendChild(document.createElement('div'))
  layout(page, 600, 2400)
  vi.spyOn(page, 'clientWidth', 'get').mockReturnValue(400)
  const hit = vi.spyOn(document, 'elementFromPoint').mockReturnValue(row)
  const pending = new Map()
  let id = 0, time = 0
  vi.stubGlobal('requestAnimationFrame', callback => (pending.set(++id, callback), id))
  vi.stubGlobal('cancelAnimationFrame', id => pending.delete(id))
  vi.stubGlobal('DragEvent', MouseEvent) // happy-dom's DragEvent lacks pointer coordinates
  const frame = () => {
    time += 16
    for (const [id, callback] of [...pending]) {
      pending.delete(id)
      callback(time)
    }
  }
  scope = effectScope()
  const drag = scope.run(() => settingsDrag({ value: root }))
  const send = (target, type, y) => target.dispatchEvent(new DragEvent(type, {
    bubbles: true, cancelable: true, clientX: 120, clientY: y,
  }))
  return { root, row, hit, drag, send, frame, pending }
}
afterEach(() => {
  scope.stop()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.replaceChildren()
  page.removeAttribute('style')
  page.scrollTop = 0
  delete page.scrollBy
})

it('scrolls on a stationary internal drag and drops on the row now under the pointer', () => {
  const { root, row, hit, drag, send, frame, pending } = setup()
  const destination = root.appendChild(document.createElement('div'))
  const item = { from: 'order', code: 'RifleW' }
  const staleDrop = vi.fn()
  row.addEventListener('drop', staleDrop)
  row.addEventListener('dragover', event => drag.over(event, 'move', 0))
  const accept = vi.fn(event => drag.finish(event))
  destination.addEventListener('drop', accept)
  send(root, 'dragover', 590)
  frame()
  expect(page.scrollTop).toBe(0) // external drags don't activate the scroller
  drag.start({}, item)
  send(row, 'dragover', 590)
  expect(row.hasAttribute('data-drop-edge')).toBe(true)
  frame()
  const first = page.scrollTop
  expect(first).toBeGreaterThan(0)
  hit.mockReturnValue(destination)
  frame()
  expect(page.scrollTop).toBeGreaterThan(first)
  send(row, 'drop', 590)
  expect(staleDrop).not.toHaveBeenCalled()
  expect(accept).toHaveReturnedWith(item)
  expect(accept.mock.calls[0][0].clientY).toBe(590)
  expect(pending.size).toBe(0)
  expect(root.classList.contains('dragging')).toBe(false)
  expect(row.hasAttribute('data-drop-edge')).toBe(false)
})

it('uses sticky insets for edge zones and stops on native cancellation', () => {
  const { root, row, hit, drag, send, frame, pending } = setup()
  page.style.scrollPaddingTop = '50px'
  page.style.scrollPaddingBottom = '45px'
  page.scrollTop = 200
  const planner = root.appendChild(document.createElement('div'))
  planner.className = 'stockpile-report compact'
  const totals = planner.appendChild(document.createElement('div'))
  totals.className = 'totals'
  totals.style.top = '50px'
  layout(totals, 55, 55, 50)
  drag.start({}, { from: 'separator' })
  send(row, 'dragover', 150)
  frame()
  expect(page.scrollTop).toBeLessThan(200)
  const above = page.scrollTop
  hit.mockReturnValueOnce(null)
  send(row, 'dragleave', -1)
  frame()
  expect(page.scrollTop).toBe(above)
  expect(drag.item).toEqual({ from: 'separator' })
  send(row, 'dragover', 510)
  frame()
  expect(page.scrollTop).toBeGreaterThan(above)
  send(row, 'dragend', 510)
  expect(pending.size).toBe(0)
  expect(drag.item).toBeNull()
})

it('scrolls a nested list first and cleans up on editor disposal', () => {
  const { root, row, drag, send, frame, pending } = setup()
  const list = root.appendChild(document.createElement('div'))
  list.appendChild(row)
  list.style.overflowY = 'auto'
  layout(list, 180, 400, 410)
  drag.start({}, { from: 'filter', code: 'RifleW' })
  send(row, 'dragover', 580)
  frame()
  expect(list.scrollTop).toBeGreaterThan(0)
  expect(page.scrollTop).toBe(0)
  list.scrollTop = 220
  frame()
  expect(page.scrollTop).toBeGreaterThan(0)
  scope.stop()
  send(row, 'dragover', 580)
  expect(pending.size).toBe(0)
  expect(drag.item).toBeNull()
})
