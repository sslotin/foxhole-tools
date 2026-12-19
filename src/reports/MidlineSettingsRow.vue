<script setup>
import { computed, ref } from 'vue'
import Crate from '../components/Crate.vue'
import TrashIcon from './TrashIcon.vue'
import { metadata } from '../game-data.mjs'
import { crateTypes } from './layout.mjs'
import { MAX_CRATES, readCrateInput } from './quantities.mjs'

const props = defineProps({ code: String, profile: Object, isExpanded: Function, unlisted: Boolean })
const expanded = computed(() => props.isExpanded?.(props.code) ?? false)
const emit = defineEmits(['drag-item', 'expand', 'close', 'list', 'remove'])
const row = ref(null)

function expand() {
  if (!props.unlisted) emit('expand')
}
function hover() {
  if (!document.activeElement?.closest('.crate-editor .target-count')) expand()
}
function leave(event) {
  if (!row.value || !expanded.value) return
  const next = event.type === 'focusout' ? event.relatedTarget : document.activeElement
  if (!next && row.value.matches(':hover')) return
  if (!row.value.contains(next)) emit('close')
}
function dismiss() {
  row.value.querySelector('.line').focus({ preventScroll: true })
  emit('close')
}
function changeTarget(input) {
  const { code, profile } = props
  const count = readCrateInput(input, profile.targets[code], null)
  if (count == null) delete profile.targets[code]
  else profile.targets[code] = count
}
</script>

<template>
  <div ref="row" class="editor-row crate-editor" :data-code="code" @mouseenter="hover" @mouseleave="leave"
    @focusin="expand" @focusout="leave" @keydown.esc.prevent="dismiss">
    <Crate :name="code" :type="crateTypes[code]" editing draggable="true" tabindex="0" :role="unlisted ? 'button' : 'group'"
      :aria-label="`${unlisted ? 'list' : 'edit'} ${metadata[code].displayName}`" :class="{ targeting: expanded && !unlisted }"
      @dragstart="emit('drag-item', $event)" @click="expand"
      @keydown.enter.self.prevent="emit(unlisted ? 'list' : 'expand')" @keydown.space.self.prevent="emit(unlisted ? 'list' : 'expand')">
      <template v-if="!unlisted" #target="{ target }">
        <input v-show="expanded" class="crate-target" type="number" inputmode="numeric" min="0" :max="MAX_CRATES"
          :aria-label="`${code} crate target`" :value="profile.targets[code] ?? ''" :placeholder="target"
          @wheel.passive="$event.currentTarget.blur()" @input="changeTarget($event.target)">
        <button v-show="expanded" type="button" data-action="remove" :aria-label="`unlist ${code}`" @click.stop="emit('remove')"><TrashIcon /></button>
      </template>
    </Crate>
  </div>
</template>

<style scoped>
.crate-editor { background: #000; margin-bottom: 3px; }
.crate-editor:nth-child(odd) { background: #111; }
.crate-editor:is(:hover, :focus-within) { background: #222; }
.crate-editor .line[draggable] { margin: 0; background: inherit; cursor: grab; user-select: none; scroll-margin-block: 4rem; }
.crate-editor .line :deep(:is(.name, input:disabled)) { pointer-events: none; }
/* Keep the count in flow to reserve its exact height, even for wrapped quantities. */
.crate-editor .targeting :deep(.target-count > span) { visibility: hidden; }
.crate-editor .line .crate-target, .crate-editor .line button {
  position: absolute; top: 50%; transform: translateY(-50%); height: 30px;
  box-sizing: border-box; font: inherit; color: #ddd; padding: 0;
}
.crate-editor .line .crate-target {
  left: 0; width: 100%; font-size: 16px; text-align: center; appearance: textfield;
  background: #181818; border: 1px solid #555; border-radius: 4px;
}
.crate-target::-webkit-inner-spin-button { appearance: none; }
.crate-editor .line button { right: 100%; cursor: pointer; width: 28px; border: 0; background: none; }
@container report (width < 560px) {
  .crate-editor .line button { width: 40px; }
}
</style>
