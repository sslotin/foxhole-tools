<script setup>
// Shared fact treatments for the article masthead and the inert preview card.
defineProps({
  facts: { type: Array, required: true },
  design: { type: String, required: true },
})
</script>

<template>
  <table v-if="facts.length && design === 'technical'" class="spec-table" aria-label="Quick facts">
    <tbody>
      <tr v-for="fact in facts" :key="fact.label">
        <th scope="row">{{ fact.label }}</th><td>{{ fact.value }}</td>
      </tr>
    </tbody>
  </table>
  <dl v-else-if="facts.length" class="facts" :class="design" aria-label="Quick facts">
    <div v-for="fact in facts" :key="fact.label" class="fact">
      <dt>{{ fact.label }}</dt><dd>{{ fact.value }}</dd>
    </div>
  </dl>
</template>

<style scoped>
.facts, .spec-table {
  margin: 0;
  font-size: .87em;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.facts dt, .spec-table th { color: #aeb9c7; }
.facts dd { margin: 0; font-weight: 600; }
.compact { display: flex; flex-wrap: wrap; gap: .45em; }
.compact .fact {
  flex: 0 1 auto;
  min-width: 0;
  padding: .4em .65em;
  border: 1px solid #39434f;
  border-radius: .5em;
  background: #222830;
}
.compact dt { font-size: .86em; }
.spec-table { border-collapse: collapse; width: 100%; }
.spec-table th, .spec-table td { border-bottom: 1px solid #39434f; padding: .38em .6em; text-align: left; }
.spec-table th { width: 36%; font-weight: 500; background: #202630; }
.spec-table td { font-variant-numeric: tabular-nums; }
.editorial .fact { border-top: 1px solid #42403a; padding: .38em 0; }
.editorial .fact:not(:first-child) { display: flex; flex-wrap: wrap; gap: 0 .55em; }
.editorial .fact:first-child dd { font: 1.55em/1.2 Georgia, serif; }
.editorial .fact:first-child dt { color: #ded0ae; font-size: .82em; letter-spacing: .075em; text-transform: uppercase; }
</style>
