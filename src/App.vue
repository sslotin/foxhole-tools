<script setup>
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import { browserStorage, HISTORY_KEY, MAX_SCANS, readHistory, saveScan, deleteScan, duplicateScan, scanCSV, commitImport } from './components/scan-history.mjs'
import { loadSettings } from './components/report-settings.mjs'
import { sameSite, scopeConflict } from './reports/selection.mjs'
import { looksLikeScan, pageAt, pagePath, telemetryPath } from './site/navigation.mjs'
import { createShare, getShare, sendEvent } from './site/services.mjs'
import SiteHeader from './site/SiteHeader.vue'
import FactionLogo from './site/FactionLogo.vue'
import { page } from './site/async-page.mjs'
import MapFrame from './war-replay/MapFrame.vue'

const MapWorkspace = page(() => import('./war-map/MapWorkspace.vue'), MapFrame)
const Search = page(() => import('./components/Search.vue'))
const ReportWorkspace = page(() => import('./reports/ReportWorkspace.vue'))
const TipsPage = page(() => import('./tips/TipsPage.vue'))
const TechPage = page(() => import('./site/TechPage.vue'))
const ItemReview = page(() => import('./item-review/ItemReview.vue'))
const LogoReview = page(() => import('./site/LogoReview.vue'))
// Optional hover help must not render a second page error when a shared chunk fails.
const ItemTooltipHost = defineAsyncComponent({ loader:() => import('./components/ItemTooltipHost.vue'), errorComponent:() => null })

let storage = browserStorage()
const read = key => { try { return storage?.getItem(key) } catch { return null } }
function set(key, value) { try { storage?.setItem(key, value) } catch { /* still works for this tab */ } }
const settings = reactive(loadSettings(storage))
provide('settings', settings)
watch(settings, () => set('settings', JSON.stringify(settings)))

function track(event) {
  const key = 'foxhole.analytics.id'
  let userId = read(key)
  if (!/^[\w-]{16,128}$/.test(userId ?? '')) {
    userId = globalThis.crypto?.randomUUID?.()
    if (!userId) return
    set(key, userId)
  }
  void sendEvent({ ...event, userId }).catch(() => {})
}
function trackPage(page) {
  const path = telemetryPath(page)
  if (path) track({ type: 'page', path })
}

const route = shallowRef(pageAt(location.pathname))
const share = shallowRef(null)
const batch = shallowRef(null), batchIssue = ref('')
const shareFailure = ref(''), retryShare = ref(0)
const activePage = computed(() => route.value.page === 'share' ? share.value?.mode : route.value.page)
const isReport = computed(() => ['frontline', 'midline'].includes(activePage.value))
const sharedReport = computed(() => route.value.page === 'share')
const report = ref(null), calculator = ref(null)
// The lazy workspace can have a loading component ref before it exposes its selection.
const canShare = computed(() => isReport.value ? !!report.value?.selectedIds?.length
  : activePage.value === 'calc' && route.value.page !== 'share' && !!calculator.value?.hasProducts)
// Decoding up to 80 saved inventories is unnecessary on map, catalog and
// calculator visits. A paste already gives us an up-to-date history.
const history = shallowRef(null), ephemeral = shallowRef([])
watch(isReport, active => {
  if (active && !history.value) history.value = readHistory(storage)
}, { immediate:true })
const allScans = computed(() => [...ephemeral.value.map(scan => ({ ...scan, temporary:true })), ...history.value.entries]
  .sort((a, b) => b.savedAt - a.savedAt))
const scans = computed(() => allScans.value.filter(s => s.report.isStockpile === (activePage.value === 'midline')))
const current = reactive({ frontline: null, midline: null })
// Multiple pastes can precede the same Vue render, especially on first load.
// Keep only IDs until the local workspace applies them, never another copy of a CSV.
const pending = { frontline: [], midline: [] }
const repeatedScan = shallowRef(null)
const pasteRevision = reactive({ frontline: 0, midline: 0 })
// In-memory only. A shared preview never replaces a local draft.
const drafts = {}
const faction = ref(read('foxhole.map.faction') === 'colonial' ? 'colonial' : 'warden')
function cycleFaction() {
  faction.value = faction.value === 'warden' ? 'colonial' : 'warden'
  set('foxhole.map.faction', faction.value)
}
const notices = ref(''), shareUrl = ref(''), waiting = ref(false), copied = ref(false)
let copiedTimer
const tech = shallowRef(null)
const error = ref('')
let techRun = 0, importRun = 0, shareRun = 0, stopWatchingShare

// A link belongs to the view that created it. Late requests must not overwrite
// the clipboard or disable sharing on a different report, even on the same URL.
function clearFeedback() {
  stopWatchingShare?.()
  stopWatchingShare = null
  shareRun++
  clearTimeout(copiedTimer)
  copied.value = waiting.value = false
  error.value = notices.value = shareUrl.value = ''
}
function closeImport() {
  importRun++
  batch.value = null
  clearFeedback()
}
function syncRoute() {
  const next = pageAt(location.pathname)
  if (next.path !== location.pathname && next.page !== 'missing') window.history.replaceState(null, '', next.path + location.search + location.hash)
  if (next.path !== route.value.path) {
    closeImport()
    repeatedScan.value = null
    route.value = next
    trackPage(next.page)
  }
  document.title = next.page === 'map' ? "s6's foxhole tools" : `${next.page} · foxhole tools`
  // Shared links already identify their mode, even while the payload is loading.
  const mode = next.mode ?? next.page
  const icon = ['frontline', 'midline', 'calc', 'data', 'tips', 'about'].includes(mode)
    ? `/favicons/${mode}.png` : '/favicon.png'
  const link = document.querySelector('link[rel="icon"]')
  if (link && link.getAttribute('href') !== icon) link.href = icon
}
function navigate(to) {
  if (typeof to !== 'string' || !to.startsWith('/') || to.startsWith('//')) return
  const url = new URL(to, location.origin)
  if (url.origin !== location.origin) return
  if (url.href !== location.href) {
    window.history.pushState(null, '', url)
    if (url.pathname !== route.value.path) window.scrollTo(0, 0)
    else if (url.pathname === '/') {
      // A header click can remove a replay query without changing the app page.
      window.dispatchEvent(new PopStateEvent('popstate'))
    }
  }
  syncRoute()
}
// A failed link remains failed until retried. Dismissing an unrelated paste
// error must not turn it back into an endless loading indicator.
watch([route, retryShare], async ([next], _, onCleanup) => {
  share.value = null
  shareFailure.value = ''
  if (!next.id) return
  const abort = new AbortController()
  onCleanup(() => abort.abort())
  try {
    const result = await getShare(next.mode, next.id, abort.signal)
    if (!abort.signal.aborted) share.value = result
  } catch (e) { if (!abort.signal.aborted) shareFailure.value = e.message || 'could not open this share' }
}, { immediate: true })

async function makeShare() {
  if (waiting.value || !canShare.value) return
  const mode = activePage.value
  clearFeedback()
  const run = shareRun
  waiting.value = true
  try {
    const readPlan = mode === 'calc' ? calculator.value.serializeCalculatorState : () => report.value?.shareView()
    const data = readPlan()
    if (!data) throw new Error('select a scan to share first')
    if (mode === 'calc' && !data.desired.length) throw new Error('select a product to share first')
    // Observe just this snapshot's inputs while the request or link is visible.
    // Editing an order on the same URL also makes its old link stale.
    // A cross-tab refresh rebuilds the scan objects, even for an unrelated
    // inventory. Compare the actual payload after selection revalidation.
    stopWatchingShare = watch(() => JSON.stringify(readPlan()), clearFeedback, { once:true, flush:'post' })
    const { id } = await createShare(mode, data)
    if (run !== shareRun) return
    const url = new URL(`${pagePath(mode)}/${id}`, location.origin).href
    try {
      await navigator.clipboard.writeText(url)
      if (run !== shareRun) return
      copied.value = true
      copiedTimer = setTimeout(() => { copied.value = false }, 1600)
    } catch {
      if (run !== shareRun) return
      shareUrl.value = url
      notices.value = 'copy the share link below'
    }
  } catch (e) {
    if (run !== shareRun) return
    clearFeedback()
    error.value = e.message || 'could not share this view'
  } finally { if (run === shareRun) waiting.value = false }
}

function removeScan(id) {
  const ids = [].concat(id)
  const result = deleteScan(storage, ids)
  if (!result.entries.some(scan => ids.includes(scan.id))) ephemeral.value = ephemeral.value.filter(s => !ids.includes(s.id))
  clearFeedback()
  history.value = result
  notices.value = result.issue.toLowerCase()
}
function localScanIds(mode) {
  // A shared workspace never replaces the local draft beneath it.
  if (activePage.value === mode && !sharedReport.value && report.value?.selectedIds) return report.value.selectedIds
  const draft = drafts[mode]
  return draft ? [...draft.targetIds, ...draft.sourceIds] : []
}
function openScan(scan, message, { repeated, replacedId, reset } = {}) {
  const mode = scan.report.isStockpile ? 'midline' : 'frontline'
  navigate(pagePath(mode))
  closeImport()
  const earlier = reset || mode === 'frontline' ? [] : pending[mode]
  pending[mode] = [...earlier, { id:scan.id, replacedId, reset }]
  current[mode] = scan.id
  pasteRevision[mode]++
  repeatedScan.value = repeated ? { id:scan.id, revision:pasteRevision[mode] } : null
  notices.value = message
}
function addCSV(text) {
  const scan = scanCSV(text)
  // Re-read storage on every paste: another tab may have added or removed the
  // scan before its storage event arrives. Retry a failed save with the original
  // identity and timestamp so an edited in-memory plan stays selected.
  const temporary = duplicateScan(ephemeral.value, scan)
  const candidate = temporary ?? scan
  storage ??= browserStorage()
  const { removed, ...result } = saveScan(storage, candidate)
  history.value = result
  const saved = duplicateScan(result.entries, candidate)
  // Another tab may already have saved the temporary CSV under a different ID.
  let replacedId = temporary && saved && saved.id !== temporary.id ? temporary.id : null
  let evicted = removed
  if (saved && temporary) ephemeral.value = ephemeral.value.filter(row => row.id !== temporary.id)
  if (!saved && !temporary) {
    const rows = [scan, ...ephemeral.value]
    evicted = rows.splice(12)
    ephemeral.value = rows
  }
  // Both storage limits can evict a selected source before its rescan is
  // applied. Translate the ID first, including in suspended drafts.
  const opened = saved ?? candidate
  if (!replacedId && evicted?.length && opened.report.isStockpile) {
    const ids = localScanIds('midline')
    replacedId = evicted.find(old => ids.includes(old.id) && sameSite(old, opened) && !scopeConflict(old, opened))?.id
  }
  openScan(opened, history.value.issue.toLowerCase(), { repeated:opened.id !== scan.id, replacedId })
  track({ type: 'scan', raw: text })
}
function addBatch(plan, openFirst) {
  if (!batch.value || !plan.added?.length) return
  const result = commitImport(storage, plan)
  if (result.issue) {
    history.value = readHistory(storage)
    batchIssue.value = result.issue
    return
  }
  history.value = result
  const mid = plan.added.filter(scan => scan.report.isStockpile).length
  const saved = `saved ${plan.added.length - mid} frontline · ${mid} midline.`
  if (openFirst) {
    openScan(plan.added[0], `${saved} opened the first selected scan.`, { reset:true })
  } else {
    batch.value = null
    clearFeedback()
    notices.value = saved
  }
  for (const scan of plan.added) track({ type:'scan', raw:scan.raw })
}
const maxPasteBytes = 4 * 1024 * 1024
async function openExport({ text, files }) {
  const run = ++importRun
  batch.value = null
  clearFeedback()
  try {
    if (files?.length > 1) {
      if (files.length > MAX_SCANS || files.reduce((total, f) => total + f.size, 0) > maxPasteBytes) {
        throw new Error(`select up to ${MAX_SCANS} CSVs totaling at most 4 MiB`)
      }
      const { default:component } = await import('./reports/ScanBatch.vue')
      if (run !== importRun) return
      storage ??= browserStorage()
      history.value = readHistory(storage)
      batchIssue.value = ''
      const activeIds = ['frontline', 'midline'].flatMap(localScanIds)
      batch.value = { component, files, run, activeIds }
      return
    }
    const file = files?.[0]
    if (file) {
      if (file.size > maxPasteBytes) throw new Error('export is too large')
      text = await file.text()
      if (run !== importRun) return
      if (!looksLikeScan(text)) throw new Error('not a supported foxhole export')
    }
    addCSV(text)
  } catch (e) { if (run === importRun) error.value = `could not open export: ${e.message}` }
}
async function acceptImage(file) {
  const sequence = ++techRun
  batch.value = null
  navigate('/tech')
  if (tech.value?.url) URL.revokeObjectURL(tech.value.url)
  tech.value = { status: 'reading screenshot…' }
  const reader = await import('./site/tech-scan.mjs').catch(() => null)
  if (sequence !== techRun) return
  if (!reader) {
    tech.value = { status:'could not load screenshot recognition. check your connection and reload.' }
    return
  }
  const { maxImageBytes, recognizeLabels, rememberTechScan, asDataURL } = reader
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > maxImageBytes) {
    tech.value = { status: 'choose a png, jpeg or webp screenshot under 4 MiB.' }
    return
  }
  const url = URL.createObjectURL(file)
  tech.value = { status: 'reading screenshot…', url }
  try {
    if (!import.meta.env.DEV) throw new Error('screenshot recognition is only available on the local dev server')
    const response = await fetch('/__local/ocr', { method: 'POST', headers: { 'Content-Type': file.type }, body: file, signal: AbortSignal.timeout(12_000) })
    const result = await response.json()
    if (!response.ok || typeof result.text !== 'string') throw new Error(result.error ?? 'could not read screenshot')
    if (sequence !== techRun) return
    const labels = recognizeLabels(result.text)
    const savedAtUtc = new Date().toISOString()
    const raw = labels.length ? await asDataURL(file) : null
    if (sequence !== techRun) return
    const status = raw ? rememberTechScan(storage, { raw, savedAtUtc }) || 'recognized and saved locally' : 'no verifiable tech labels found; image not saved'
    tech.value = { text: result.text, labels, status, url }
  } catch (e) { if (sequence === techRun) tech.value = { url, status: e.message } }
}
// Don't let dropped files navigate away from an unsaved plan or submit scans.
function ignoreFiles(event) {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
}
function onPaste(event) {
  const files = [...(event.clipboardData?.files ?? [])]
  if (files.length > 1) {
    event.preventDefault()
    return openExport({ files })
  }
  const file = files[0]
  if (file) {
    const image = file.type.startsWith('image/')
    if (!image && !file.type.startsWith('text/') && !/\.csv$/i.test(file.name)) return
    event.preventDefault()
    if (image) { importRun++; return acceptImage(file) }
    return openExport({ files })
  }
  const text = event.clipboardData?.getData('text/plain') || ''
  if (looksLikeScan(text)) { event.preventDefault(); return openExport({ text }) }
}
function onStorage(event) {
  if (event.key !== HISTORY_KEY && event.key !== null) return
  // Invalidate off-page history rather than decoding every other tab's paste.
  history.value = isReport.value || batch.value ? readHistory(storage) : null
}
const handlers = { paste: onPaste, dragover: ignoreFiles, drop: ignoreFiles }
onMounted(async () => {
  for (const [type, handler] of Object.entries(handlers)) document.addEventListener(type, handler)
  window.addEventListener('popstate', syncRoute)
  window.addEventListener('storage', onStorage)
  syncRoute()
  trackPage(route.value.page)
  if (location.hash) { await nextTick(); document.getElementById(location.hash.slice(1))?.scrollIntoView?.() }
})
onBeforeUnmount(() => {
  for (const [type, handler] of Object.entries(handlers)) document.removeEventListener(type, handler)
  window.removeEventListener('popstate', syncRoute)
  window.removeEventListener('storage', onStorage)
  if (tech.value?.url) URL.revokeObjectURL(tech.value.url)
  techRun++
  importRun++
  clearFeedback()
})
</script>

<template>
  <SiteHeader :page="activePage" @navigate="navigate">
    <button v-if="activePage === 'map'" type="button" class="faction" :title="`map faction: ${faction}`" :aria-label="`map faction: ${faction}`" @click="cycleFaction">
      <FactionLogo :faction="faction" />
    </button>
    <button v-if="isReport || (activePage === 'calc' && route.page !== 'share')" type="button" class="share-icon" :disabled="waiting || !canShare"
      aria-label="share" :aria-description="isReport ? 'Copy a link including selected stockpiles and the current layout. Anyone with the link can view them.' : 'Copy a read-only link. Anyone with the link can view it.'" @click="makeShare">
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="5" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="m7.65 10.58 7.7-4.16m-7.7 7 7.7 4.16"/>
      </svg>
      <span v-if="copied" role="status" class="share-feedback" :class="{ 'with-faction': isReport }">link copied to clipboard</span>
    </button>
    <span v-if="route.page === 'share' && !isReport" class="share-badge">shared view</span>
    <template #notice>
      <div v-if="notices || error || shareUrl" class="site-notice" :role="error ? 'alert' : 'status'">
        <span>{{ error || notices }} <a v-if="shareUrl" :href="shareUrl">{{ shareUrl }}</a></span>
        <button type="button" class="top-action" aria-label="dismiss notice" @click="clearFeedback">×</button>
      </div>
    </template>
  </SiteHeader>
  <main v-if="route.page === 'share' && !share" class="text-page">
    <template v-if="shareFailure">
      <p role="alert">share unavailable: {{ shareFailure }}</p>
      <button type="button" class="top-action" @click="retryShare++">try again</button>
    </template>
    <p v-else role="status">loading shared view…</p>
  </main>
  <MapWorkspace v-else-if="activePage === 'map'" managed :faction="faction" />
  <ReportWorkspace v-else-if="isReport" :key="activePage + ':' + route.id" ref="report"
    :mode="activePage" :scans="scans" :current-id="sharedReport ? null : current[activePage]" :paste-revision="pasteRevision[activePage]"
    :draft="sharedReport ? null : drafts[activePage]" :repeat="sharedReport ? null : repeatedScan"
    :pastes="sharedReport ? null : pending[activePage]" @opened="pending[$event] = []"
    @suspend="drafts[$event.mode] = $event"
    :snapshot="share?.data" @delete="!sharedReport && removeScan($event)" />
  <Search v-else-if="activePage === 'data' || activePage === 'calc'" ref="calculator" :key="route.id || activePage"
    :mode="activePage" :path="activePage === 'calc' ? '/calc' : route.path" :preview-state="share?.data" @navigate="navigate" />
  <TipsPage v-else-if="activePage === 'tips'" />
  <TechPage v-else-if="activePage === 'tech'" :scan="tech" />
  <ItemReview v-else-if="activePage === 'item-review'" />
  <LogoReview v-else-if="activePage === 'logo-review'" />
  <main v-else-if="activePage === 'about'" class="text-page">
    <h1>About</h1>
    <p>A collection of lightweight tools for Foxhole logistics.</p>
    <p>Access management, notifications, specialized statistics and other features that require persistent tracking are omitted by design. For group coordination, I recommend using share links and standard Discord features, or writing a simple bot that suits your specific needs.</p>
    <p>The app has been significantly updated on December 15, 2026. Expect some bugs.</p>
    <p>All feedback is welcome via Discord DMs: <a href="https://discord.com/users/___s6">___s6</a></p>
    <p>Historical map images © Siege Camp (Clapfoot), <a href="https://github.com/clapfoot/warapi">War API</a>, <a href="https://creativecommons.org/licenses/by-nc/4.0/">CC BY-NC 4.0</a>. <a href="/replay/terrain/credits.txt">Resized and converted to WebP.</a></p>
    <h1>Privacy</h1>
    <p>Your settings and stockpile data are stored locally in the browser. Shared links never expire; anyone with a link can view its contents.</p>
    <p>The app sends page visits and valid stockpile CSVs to the analytics server, along with a random browser-generated user ID. This data is retained privately to improve the tools and never shared with anyone.</p>
  </main>
  <main v-else class="text-page"><h1>page not found</h1><a href="/" @click.prevent="navigate('/')">open map</a></main>
  <component v-if="batch" :is="batch.component" :key="batch.run" :files="batch.files" :history="history" :temporary="ephemeral"
    :issue="batchIssue" :active-ids="batch.activeIds" @cancel="batch = null" @save="addBatch" />
  <ItemTooltipHost v-if="activePage === 'data' || activePage === 'calc' || isReport" />
</template>

<style lang="sass">
:root
  --bar-height: 3.15rem
  scroll-padding-top: var(--bar-height)
  --sidebar-border: #333
  --sidebar-bg: #222
  color-scheme: dark
// Reserve space only where opening the editor would change the grid width.
@media (max-width: 1359px)
  :root:has(.report-workspace)
    scrollbar-gutter: stable
    &::-webkit-scrollbar
      width: 3px
    &::-webkit-scrollbar-thumb
      background: #555
    @supports not selector(::-webkit-scrollbar)
      scrollbar-width: thin
body
  font-size: 18px
  font-family: 'Open Sans', sans-serif
  background: #222
  color: #ddd
  margin: 0
  overflow-x: clip
// A transient scrollbar must not lock a full-width map into the stacked
// layout at the 1000px breakpoint. Embedded maps still size to their host.
@media (min-width: 1000px)
  #app > .war-replay, #app > .map-workspace.managed
    width: 100vw
.workspace-sidebar
  background: var(--sidebar-bg)
  border-right: 1px solid var(--sidebar-border)
  min-width: 0
.top-action
  background: #303030
  color: #ddd
  border: 1px solid #676767
  border-radius: .25rem
  font: inherit
  font-size: .82rem
  padding: .3rem .6rem
  cursor: pointer
  &:hover
    background: #444
  &:disabled
    opacity: .6
.topbar-controls:has(.share-feedback) .faction-hint
  visibility: hidden
.share-feedback
  position: absolute
  top: calc(100% + 4px)
  right: 0
  font-size: 13px
  white-space: nowrap
  color: #ddd
  background: #171717
  border: 1px solid #555
  border-radius: 4px
  padding: 5px 9px
  pointer-events: none
  &.with-faction
    right: -36px
.share-icon
  position: relative
  display: grid
  place-items: center
  color: #bbb
  width: 36px
  height: 40px
  background: none
  border: none
  cursor: pointer
  &:hover, &:focus-visible
    color: #fff
  &:disabled
    color: #555
    cursor: default
  @media (pointer: coarse), (max-width: 675px)
    width: 42px
    height: 42px
.faction
  padding: .1rem .25rem
  display: grid
  place-items: center
  background: transparent
  border: 0
  cursor: pointer
  &:hover img
    opacity: .8
.site-notice
  grid-column: 1 / -1
  min-width: 0
  max-height: 25dvh
  overflow: auto
  display: flex
  align-items: center
  gap: .55rem
  padding: .35rem .85rem
  background: #333
  font-size: .85rem
  overflow-wrap: anywhere
  a
    color: #ddd
  button:last-child
    margin-inline-start: auto
    flex-shrink: 0
.scan-batch
  color: inherit
  background: #222
  border: 1px solid #555
  border-radius: .45rem
  box-sizing: border-box
  width: min(25rem, 94vw)
  max-height: 90dvh
  font-size: 1rem
  &::backdrop
    background: #000a
.share-badge
  color: #aaa
  font-size: .8rem
#app > .text-page
  padding: 16px clamp(10px, 3vw, 2rem) 4rem
.text-page
  max-width: 700px
  margin: 0 auto
  font-size: 15px
  line-height: 1.6
  color: #aaa
  overflow-wrap: anywhere
  h1, h2
    color: #ddd
    font-size: 19px
    font-weight: 600
    margin: 0 0 14px
  h2
    font-size: 17px
    margin: 22px 0 6px
  p
    margin: 0 0 14px
  strong
    color: #ccc
    font-weight: 600
  a
    color: #ccc
    &:hover
      color: white
code
  background: #333
  padding: 2px 6px
  border-radius: 3px
  font-size: .88em
@media (max-width: 675px)
  .top-action
    min-height: 40px
    min-width: 40px
    font-size: .88rem
  .text-page
    input, select
      max-width: 100%
    label
      display: inline-flex
      align-items: center
      min-height: 44px
      gap: .35rem
</style>
