<script setup lang="ts">
defineProps<{
  label?: string
}>()
</script>

<template>
  <section class="prompt-bar" :aria-label="label || '对话输入'">
    <slot />
  </section>
</template>

<style scoped>
.prompt-bar {
  position: relative;
  z-index: 1;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
}
</style>
