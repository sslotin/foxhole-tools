// @vitest-environment happy-dom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import DayClock from './DayClock.vue'

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

it('updates the centered age and moves the marker from day to night at the midpoint', async () => {
  vi.useFakeTimers()
  const interval = vi.spyOn(globalThis, 'setInterval')
  const clear = vi.spyOn(globalThis, 'clearInterval')
  const dusk = new Date(2026, 11, 12, 7, 30).getTime()
  vi.setSystemTime(dusk - 1_000)
  const clock = mount(DayClock, { props: { at: dusk - 61_000 } })
  try {
    const marker = clock.get('.marker').element
    expect(parseFloat(marker.style.left)).toBeLessThan(50)
    expect(clock.attributes('aria-label')).toContain('Estimated day.')
    expect(clock.find('svg, button, input, details, [tabindex], [title]').exists()).toBe(false)
    expect(clock.text()).toBe('1:00')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(clock.text()).toBe('1:01')
    expect(clock.attributes('aria-label')).toBe('Last scan: 1:01 (minutes:seconds) ago. Estimated night.')
    expect(marker.style.left).toBe('50%')

    vi.setSystemTime(dusk + 120_000)
    document.dispatchEvent(new Event('visibilitychange'))
    await nextTick()
    expect(clock.text()).toBe('3:01')
    expect(parseFloat(marker.style.left)).toBeGreaterThan(50)
  } finally {
    clock.unmount()
  }
  expect(clear).toHaveBeenCalledWith(interval.mock.results[0].value)
})
