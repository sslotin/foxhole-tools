import { ref } from 'vue'

// Native maxlength can silently accept a prefix that is itself a valid but
// different expression. Check the entire insertion, including replacements.
export function useFormulaInput() {
  const tooLong = ref(false)
  function guardFormula(event) {
    const { value, selectionStart, selectionEnd, maxLength } = event.target
    const remaining = maxLength - value.length + selectionEnd - selectionStart
    if (event.data && event.data.replace(/\r\n?/g, '\n').length > remaining) {
      event.preventDefault()
      tooLong.value = true
    }
  }
  function acceptFormula(input, previous) {
    tooLong.value = input.value.length > input.maxLength
    if (tooLong.value) input.value = previous
    return !tooLong.value
  }
  return { tooLong, guardFormula, acceptFormula }
}
