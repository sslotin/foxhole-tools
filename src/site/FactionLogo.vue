<script setup>
defineProps({ faction: String, size: { type: Number, default: 40 }, unscaled: Boolean })
const logos = { all: '/component.png', warden: '/warden.webp', colonial: '/collie.webp' }
</script>

<template>
  <img class="faction-logo" :class="{ 'header-mark': !unscaled, component: faction === 'all' }"
    :src="logos[faction]" :width="size" :height="size" alt="">
</template>

<style scoped>
.faction-logo { display: block; object-fit: contain; }
/* Balance the marks without moving the button as the faction changes. */
.header-mark { scale: 1.075; }
.header-mark.component { scale: .925; }
</style>
