<script setup>
import { computed, ref, watch } from 'vue'
import { metadata } from '../game-data.mjs'
import Item from '../components/Item.vue'
import TrashIcon from './TrashIcon.vue'
import { getTarget, relevantItems } from '../components/items.js'
import { defaultFormula } from './profiles.mjs'
import { MAX_ITEM_FORMULA, parseFormula, formulaTarget } from './formula.mjs'
import { useFormulaInput } from './formula-input.mjs'

const props = defineProps({ code: String, profile: Object, context: Object, isExpanded: Function, unlisted: Boolean })
const expanded = computed(() => props.isExpanded?.(props.code) ?? false)
const emit = defineEmits(['drag-item', 'expand', 'close', 'list', 'remove'])
const tile = ref(null)
function hover() {
  // Don't steal a draft from a focused editor when the pointer strays.
  if (!document.activeElement?.closest('.tile-settings')) emit('expand')
}
function leave(event) {
  // Removing a focused tile during a drop can fire focusout after Vue clears its ref.
  if (!tile.value) return
  const next = event.type === 'focusout' ? event.relatedTarget : document.activeElement
  if (!next && tile.value.matches(':hover')) return
  if (!tile.value.contains(next)) emit('close')
}
function dismiss() {
  tile.value.querySelector('.item').focus({ preventScroll: true })
  emit('close')
}
const formula = computed(() => props.profile.formulas[props.code] ?? defaultFormula(props.code, props.profile.warden))
const check = computed(() => {
  try {
    const result = formulaTarget(parseFormula(formula.value), props.context)
    return result === null ? { note: 'no finite value for these counts' } : { result }
  } catch (error) { return { note: error.message } }
})
const blank = ref(false)
const { tooLong, guardFormula, acceptFormula } = useFormulaInput()
function reset() {
  blank.value = tooLong.value = false
}
watch(() => props.profile, reset)
function setShortName(value) {
  if (value) props.profile.shortNames[props.code] = value
  else delete props.profile.shortNames[props.code]
}
function changeFormula(input) {
  if (!acceptFormula(input, blank.value ? '' : formula.value)) return
  // Don't reinsert the default before the next digit while typing.
  blank.value = !input.value.trim() && input === document.activeElement
  if (input.value.trim()) props.profile.formulas[props.code] = input.value
  else delete props.profile.formulas[props.code]
}
</script>

<template>
  <div ref="tile" class="editor-row frontline-tile" :data-code="code" @mouseenter="hover" @mouseleave="leave"
    @focusin="emit('expand')" @focusout="leave" @keydown.esc.prevent="dismiss">
    <Item :name="code" :short-name="profile.shortNames[code]" :formula-target="check.result ?? 0" workspace editing display-at-zero
      draggable="true" tabindex="0" role="button" :aria-label="`${unlisted ? 'list' : 'edit'} ${metadata[code].displayName}`" :aria-expanded="unlisted ? undefined : expanded"
      @dragstart="emit('drag-item', $event)" @click="emit('expand')"
      @keydown.enter.prevent="emit(unlisted ? 'list' : 'expand')" @keydown.space.prevent="emit(unlisted ? 'list' : 'expand')">
      <template #target>
        <span v-if="!unlisted && !check.note" v-show="expanded" :id="`formula-status-${code}`" class="computed-target"> / {{ check.result }}</span>
      </template>
    </Item>
    <button v-if="!unlisted" v-show="expanded" type="button" class="tile-action" :aria-label="`unlist ${code}`" @click="emit('remove')"><TrashIcon width="14" height="14" /></button>
    <Transition v-if="!unlisted" name="expand">
      <div v-show="expanded" class="tile-settings" :inert="!expanded">
        <div class="settings-body">
          <div class="identity">{{ metadata[code].displayName }}</div>
          <label class="short-name">short name
            <input type="text" maxlength="40" :placeholder="relevantItems[code]?.short ?? metadata[code].displayName"
              :value="profile.shortNames[code]" @input="setShortName($event.target.value)" @blur="setShortName($event.target.value.trim())">
          </label>
          <label class="target-formula">target formula
            <textarea rows="2" :aria-label="`${code} target formula`" :aria-describedby="`formula-status-${code}`"
              spellcheck="false" autocapitalize="off" :maxlength="MAX_ITEM_FORMULA" :value="blank ? '' : formula" :aria-invalid="!!check.note"
              @beforeinput="guardFormula" @input="changeFormula($event.target)" @blur="reset"></textarea>
          </label>
          <small v-if="check.note" :id="`formula-status-${code}`" class="invalid">{{ check.note }}</small>
          <small v-if="tooLong" role="alert" class="invalid">not inserted: {{ MAX_ITEM_FORMULA }} character limit</small>
          <label class="zero"><input type="checkbox" :checked="profile.zero[code] ?? (getTarget(code, profile) > 0)" @change="profile.zero[code] = $event.target.checked"> display zero</label>
        </div>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.frontline-tile { position: relative; width: 112px; margin-inline: auto; }
.item { cursor: grab; user-select: none; scroll-margin-block: 4rem 14rem; }
.item[aria-expanded=true] :deep(.change) { width: 50px; line-height: 11px; }
.tile-action {
  position: absolute; right: 0; top: 0; width: 18px; height: 16px; padding: 0;
  background: none; border: 0; color: #bbb; cursor: pointer;
}
.tile-action:hover, .tile-action:focus-visible { color: white; }
.tile-settings {
  /* Animate the actual content height, including wrapped formulas. */
  position: relative; margin: -6px 0 6px;
  display: grid; grid-template-rows: 1fr; background: black;
}
.settings-body {
  min-height: 0; overflow: hidden; padding-inline: 5px;
  display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px;
  font-size: 13px; overflow-wrap: anywhere;
}
.identity { margin-top: 3px; line-height: 1.25; }
.short-name, .target-formula { color: #aaa; }
.short-name input, textarea {
  box-sizing: border-box;
  field-sizing: content;
  max-height: min(60dvh, 24rem);
  width: 100%;
  min-width: 0;
  resize: vertical;
  overflow-wrap: anywhere;
  font: 12px/1.25 monospace;
  color: #ddd;
  background: #1c1c1c;
  border: 1px solid #505050;
  border-radius: 4px;
  padding: 2px 3px;
}
textarea[aria-invalid="true"] { border-color: #b76a65; }
.invalid { color: #ed9991; }
.zero { display: flex; align-items: center; gap: .3rem; min-height: 24px; cursor: pointer; }
.zero input { width: 1rem; height: 1rem; margin: 0; }
.frontline-tile :is(input, textarea) { scroll-margin-block: 5rem .7rem; }
@media (pointer: coarse) {
  .zero, textarea { min-height: 44px; }
  .tile-action::after { content: ''; position: absolute; top: 0; right: 0; width: 40px; height: 40px; }
  .item { cursor: default; }
}
</style>
