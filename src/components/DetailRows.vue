<script setup>
import { metadata } from '../game-data.mjs'
import { gameIconUrl } from '../game-icon.mjs'
import { followCatalogLink, itemPath } from './catalog-comparison.mjs'
defineProps({ rows: { type: Array, required: true }, expanded: Boolean })
const emit = defineEmits(['select'])
function hideIcon(e) { e.target.style.visibility = 'hidden' }
</script>

<template>
  <dl class="rows">
    <div v-for="(row, i) in rows" :key="i" class="irow">
      <dt>{{ row.label }}</dt>
      <dd>
        <component :is="!expanded && row.items.length > 10 ? 'details' : 'span'" v-if="row.items">
          <summary v-if="!expanded && row.items.length > 10">{{ row.items.length }} entries</summary>
          <span class="items">
            <span v-for="(item, j) in row.items" :key="j">
              <a v-if="metadata[item.code]" :href="itemPath(item.code)" @click="followCatalogLink($event, () => emit('select', item.code))">
                <template v-if="item.qty != null">{{ item.qty }} × </template><img :src="gameIconUrl(item.code)" @error="hideIcon" :alt="item.qty == null ? '' : metadata[item.code].displayName" />
                <template v-if="item.qty == null">{{ metadata[item.code].displayName || item.code }}</template>
              </a>
              <span v-else>{{ item.qty != null ? `${item.qty} × ` : '' }}{{ item.name || item.code }}</span>
            </span>
          </span>
        </component>
        <a v-else-if="row.code && metadata[row.code]" :href="itemPath(row.code)" @click="followCatalogLink($event, () => emit('select', row.code))"><img :src="gameIconUrl(row.code)" @error="hideIcon" alt="" />{{ metadata[row.code].displayName || row.code }}</a>
        <template v-else>{{ row.value }}</template>
      </dd>
    </div>
  </dl>
</template>

<style scoped lang="sass">
.rows
  margin: 0
.irow
  display: grid
  grid-template-columns: minmax(7em, 36%) 1fr
  gap: 8px
  padding: 4px 14px
  font-size: 14px
  line-height: 1.5
  dt
    color: #aaa
    overflow-wrap: anywhere
  dd
    margin: 0
    min-width: 0
    overflow-wrap: anywhere
  a
    color: #9db4d5
    text-decoration: none
    &:hover
      text-decoration: underline
  img
    width: 18px
    height: 18px
    object-fit: contain
    vertical-align: middle
    margin-right: 4px
  summary
    cursor: pointer
.items
  display: inline-flex
  flex-wrap: wrap
  gap: 2px 8px

@container item-article (max-width: 440px)
  .irow
    grid-template-columns: 42% minmax(0, 1fr)
    padding-inline: 10px

    a
      display: inline-block
      min-height: 24px
      align-content: center
</style>
