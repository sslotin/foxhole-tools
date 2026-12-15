import { computed, ref, watch } from 'vue'
import { readOpening } from './openings.mjs'
import { useReplayFile, useReplayManifest } from './use-replay-file.mjs'

export function useOpening(warId, atlas, currentWar, json) {
  const catalog = useReplayManifest(json, '/replay/openings/manifest.json')
  const layout = useReplayFile(json, () => {
    const id = warId.value, file = catalog.data.value?.[id]?.file
    return atlas.value && id && file === `${id}.json` ? `/replay/openings/${file}` : null
  }, raw => readOpening(raw, currentWar(), atlas.value.regions))
  const showOpening = ref(false)
  watch(warId, () => { showOpening.value = false })
  return {
    opening: layout.data, showOpening,
    openingLoading: computed(() => catalog.loading.value || layout.loading.value),
    openingError: computed(() => catalog.error.value || layout.error.value),
    retryOpening: () => catalog.error.value ? catalog.retry() : layout.retry(),
  }
}
