<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { duplicateScan, exportTime, planImport, scanCSV } from '../components/scan-history.mjs'
import { localStamp } from '../local-time.mjs'
import { looksLikeScan } from '../site/navigation.mjs'

const props = defineProps({ files:Array, history:Object, temporary:Array, issue:String, activeIds:Array })
const emit = defineEmits(['save', 'cancel'])
const dialog = ref(null), rows = shallowRef([]), checked = ref(new Set()), acceptRemoval = ref(false)
const openFirst = ref(!props.activeIds.length)

onMounted(async () => {
  dialog.value.showModal()
  // Preserve paste order regardless of export time or file read latency.
  const now = Date.now()
  rows.value = await Promise.all(props.files.map(async file => {
    const name = file.name
    try {
      if (file.type.startsWith('image/')) return { name, issue:'open screenshots separately' }
      const text = await file.text()
      if (!looksLikeScan(text)) return { name, issue:'not a CSV scan' }
      const scan = scanCSV(text, now)
      return { name, scan, exported:exportTime(scan.exportedAt) }
    } catch (e) { return { name, issue:e.message || 'could not read file' } }
  }))
  // Only preselect files available at first review. A deletion in another
  // tab must not silently add an export to this import (or to analytics).
  selectAll(true)
})
onBeforeUnmount(() => dialog.value.close())

const reviewed = computed(() => {
  const seen = [], savedAt = Date.now()
  return rows.value.map(row => {
    if (!row.scan) return row
    const scan = { ...row.scan, savedAt }
    // Don't silently replace temporary IDs or the open plan. The
    // single-file retry flow resolves conflicts with a second tab.
    if (duplicateScan(props.temporary, scan)) return { ...row, issue:'temporary · open separately to retry saving' }
    if (duplicateScan(props.history.entries, scan)) return { ...row, issue:'already saved' }
    if (duplicateScan(seen, scan)) return { ...row, issue:'duplicate file' }
    seen.unshift(scan)
    return row
  })
})
const available = computed(() => reviewed.value.filter(row => !row.issue))
const selected = computed(() => available.value.filter(row => checked.value.has(row.scan.id)).map(row => row.scan))
const plan = computed(() => selected.value.length ? planImport(props.history, selected.value) : null)
const removesActive = computed(() => plan.value?.removed?.some(scan => props.activeIds.includes(scan.id)))
const ready = computed(() => plan.value && !props.history.issue && !plan.value.issue && (!plan.value.removed.length || acceptRemoval.value))
watch(plan, () => { acceptRemoval.value = false })
function selectAll(on) {
  checked.value = new Set(on ? available.value.map(row => row.scan.id) : [])
}
function save() {
  if (!ready.value) return
  // Date these together at confirmation, not when the files were pasted.
  const savedAt = Date.now(), savedAtUtc = new Date(savedAt).toISOString()
  const added = selected.value.map(scan => ({ ...scan, savedAt, savedAtUtc }))
  emit('save', planImport(props.history, added), openFirst.value)
}
function site(scan) {
  const r = scan.report
  return [r.subhex, r.stockpileType, r.stockpileName, r.hex].filter(Boolean).join(' · ')
}
</script>

<template>
  <dialog ref="dialog" class="scan-batch" aria-labelledby="batch-title" @cancel.prevent="emit('cancel')">
    <form @submit.prevent="save">
      <label class="all">
        <input type="checkbox" aria-label="select all new scans" :disabled="!available.length" :checked="!!selected.length && selected.length === available.length"
          :indeterminate="selected.length > 0 && selected.length < available.length"
          @change="selectAll($event.target.checked)" />
        <strong id="batch-title">review CSV files · {{ selected.length }} of {{ files.length }} selected</strong>
      </label>
      <p v-if="!rows.length" role="status">reading files…</p>
      <template v-else>
        <div class="batch-files">
          <p>scans are saved separately, without war or shard labels.</p>
          <label v-for="(row,i) in reviewed" :key="i" class="batch-row">
            <input type="checkbox" :disabled="!!row.issue" :checked="!row.issue && checked.has(row.scan.id)"
              @change="$event.target.checked ? checked.add(row.scan.id) : checked.delete(row.scan.id)" />
            <span><span v-if="row.scan">{{ site(row.scan) }}</span>
              <small>{{ row.name }}<template v-if="row.exported != null"> · {{ localStamp(row.exported) }}</template></small>
              <small v-if="row.issue" class="warning">{{ row.issue }}</small>
            </span>
          </label>
        </div>
        <label v-if="available.length"><input type="checkbox" v-model="openFirst" class="open-first" />
          open the first selected scan{{ activeIds.length ? ' instead of the current selection' : '' }}
        </label>
        <p class="warning">analytics is on: selected raw CSVs will be sent.</p>
        <p v-if="issue || history.issue || plan?.issue" role="alert" class="warning">{{ issue || history.issue || plan?.issue }}</p>
        <label v-if="plan?.removed?.length" class="warning">
          <input type="checkbox" class="accept-removal" v-model="acceptRemoval" />
          <span>remove the {{ plan.removed.length }} oldest saved scan{{ plan.removed.length > 1 ? 's' : '' }} to make room<template v-if="removesActive">. this includes a selected scan and can clear its plan.</template></span>
        </label>
      </template>
      <footer>
        <button type="button" class="top-action cancel-batch" @click="emit('cancel')">cancel</button>
        <button type="submit" class="top-action" :disabled="!ready">save selected</button>
      </footer>
    </form>
  </dialog>
</template>

<style scoped>
.scan-batch { width:min(35rem,94vw); font-size:.92rem; padding:.85rem; overflow-wrap:anywhere; }
form { display:flex; flex-direction:column; gap:.45rem; max-height:calc(90dvh - 2rem); }
p { margin:0; }
.batch-files p { margin-bottom:.4rem; }
label { display:flex; gap:.5rem; align-items:center; cursor:pointer; }
input { width:1.05rem; height:1.05rem; flex:none; margin:0; }
.batch-files { overflow:auto; overscroll-behavior:contain; min-height:5rem; }
.batch-row { border-top:1px solid #444; padding:.4rem 0; }
.batch-row:has(:disabled) { cursor:default; }
small { display:block; color:#bbb; }
.warning { color:#ffda90; }
footer { display:flex; justify-content:flex-end; gap:.55rem; }
@media (max-width:675px), (pointer:coarse) {
  .scan-batch { padding:.65rem; }
  label, .top-action { min-height:40px; }
  .batch-row { min-height:44px; }
}
@media (max-height:450px) {
  .scan-batch { width:min(45rem,96vw); max-height:98dvh; padding:.4rem .7rem; }
  form { max-height:calc(98dvh - 1rem); gap:.25rem; }
}
</style>
