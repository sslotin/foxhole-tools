<script setup>
import { ref, watchPostEffect } from 'vue'

const quantity = defineModel({ type: Number, required: true })
const props = defineProps({ max: { type: Number, required: true } })
const field = ref(null)

// Keep equivalent draft text (such as an exponent) while typing, but reflect
// a new quantity supplied by the plan. Canonicalize on blur.
watchPostEffect(() => {
  const value = quantity.value
  if (field.value && field.value.valueAsNumber !== value) field.value.value = String(value)
})

function update(input) {
  const value = input.valueAsNumber
  if (Number.isSafeInteger(value) && value >= 1 && value <= props.max) quantity.value = value
}
</script>

<template>
  <input ref="field" type="number" min="1" step="1" :max="max"
         @wheel.passive="$event.currentTarget.blur()"
         @input="update($event.currentTarget)" @blur="$event.currentTarget.value = String(quantity)" />
</template>
