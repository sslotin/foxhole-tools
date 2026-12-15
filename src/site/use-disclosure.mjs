import { ref, watch } from 'vue'

// The same links or controls stay inline on larger screens. Only the compact
// trigger opens a panel; dismissing it must not steal focus on an outside tap.
export function useDisclosure() {
  const panel = ref(null), toggle = ref(null), open = ref(false)
  function dismiss(event) {
    if (!panel.value?.contains(event.target)) open.value = false
  }
  function escape(event) {
    if (!open.value) return
    event.preventDefault()
    open.value = false
    toggle.value?.focus({ preventScroll:true })
  }
  watch(open, (shown, _, onCleanup) => {
    if (!shown) return
    for (const type of ['pointerdown', 'focusin']) {
      document.addEventListener(type, dismiss)
      onCleanup(() => document.removeEventListener(type, dismiss))
    }
  })
  return { panel, toggle, open, escape }
}
