<script setup>
import { computed, ref } from 'vue'
import { displayStat, MAX_STAT_FORMULA } from './frontline-stats.mjs'
import { useFormulaInput } from './formula-input.mjs'

const props = defineProps({ stat: Object, context: Object, column: Number, editing: Boolean, isExpanded: Function })
const expanded = computed(() => props.isExpanded?.(props.column) ?? false)
const emit = defineEmits(['expand', 'close'])
const trigger = ref(null)
const result = computed(() => displayStat(props.stat, props.context))
const title = computed(() => `column ${props.column + 1} stat`)
const { tooLong, guardFormula, acceptFormula } = useFormulaInput()
function changeFormula(input) {
  if (acceptFormula(input, props.stat.formula)) props.stat.formula = input.value
}
let preview = false
function hover() {
  if (expanded.value || document.activeElement?.closest('.tile-settings')) return
  preview = true
  emit('expand')
}
function activate() {
  // The first click after a hover should keep the fields open, not toggle them shut.
  emit(preview || !expanded.value ? 'expand' : 'close')
  preview = false
}
function leave(event) {
  const next = event.type === 'focusout' ? event.relatedTarget : document.activeElement
  if (!event.currentTarget.contains(next)) emit('close')
}
function dismiss() {
  trigger.value.focus({ preventScroll: true })
  emit('close')
}
</script>

<template>
  <div v-if="editing" class="stat-editor" @mouseenter="hover" @mouseleave="leave" @focusout="leave" @keydown.esc.prevent="dismiss">
    <button ref="trigger" type="button" class="column-stat" :aria-label="`edit ${title}`" :aria-expanded="expanded"
      @click="activate">{{ result.label || (result.error ? 'invalid formula' : '+ stat') }}</button>
    <Transition name="expand">
      <div v-if="expanded" class="stat-fields">
        <div class="tile-settings">
          <label>text<input v-model="stat.text" type="text" maxlength="40" :aria-label="`${title} text`"></label>
          <label>formula<textarea :value="stat.formula" rows="3" :maxlength="MAX_STAT_FORMULA" spellcheck="false" autocapitalize="off"
            :aria-label="`${title} formula`" :aria-invalid="!!result.error" @beforeinput="guardFormula"
            @input="changeFormula($event.target)" @blur="tooLong = false"></textarea></label>
          <small v-if="tooLong" role="alert">not inserted: {{ MAX_STAT_FORMULA }} character limit</small>
          <small v-if="result.error" role="alert">{{ result.error }}</small>
        </div>
      </div>
    </Transition>
  </div>
  <div v-else class="column-stat" :title="result.label">{{ result.label }}</div>
</template>

<style scoped>
.column-stat {
  display: block; box-sizing: border-box; margin: 0 auto; padding: 0 2px; width: 112px; height: 20px;
  color: #999; text-align: center;
  font-family: inherit; font-size: 10px; font-style: italic; line-height: 20px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
button.column-stat { border: 0; background: transparent; cursor: pointer; }
button.column-stat:hover, button.column-stat[aria-expanded=true] { color: #ddd; background: black; }
.stat-fields { display: grid; grid-template-rows: 1fr; width: 112px; margin: auto; }
.tile-settings { min-height: 0; overflow: hidden; padding-inline: 5px; background: black; font-size: 13px; }
label { display: block; padding-block: 3px; color: #aaa; }
input, textarea {
  display: block; box-sizing: border-box; width: 100%; padding: 3px; color: #ddd;
  background: #1c1c1c; border: 1px solid #505050; border-radius: 4px; font: 12px/1.3 monospace;
}
textarea { field-sizing: content; min-height: 4.5em; max-height: 14rem; resize: vertical; }
small { color: #ed9991; overflow-wrap: anywhere; }
/* Only the eight-column layout has a fixed second row. Keep the 20px
   stat hit area, taking the space from the margins around it instead. */
@container report (min-width: 660.8px) {
  .section:nth-child(n+9) .column-stat { margin-block: -5px; }
}
@container report (660.8px <= width < 849.6px) { .column-stat { font-size: 12px; } }
@media (pointer: coarse) { input { min-height: 40px; } }
</style>
