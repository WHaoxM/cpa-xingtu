<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

type LoadingPattern = 'Drive' | 'Dots' | 'Orbit'

const props = withDefaults(defineProps<{
  label: string
  variant?: LoadingPattern
  startedAt?: number | string | null
}>(), {
  variant: 'Drive',
  startedAt: null,
})

const chevron = Array.from({ length: 9 }, (_, index) => {
  const row = Math.floor(index / 3)
  const column = index % 3
  return (column + Math.abs(row - 1)) * 90
})
const orbitOrder = [0, 1, 2, 5, 8, 7, 6, 3]
const orbit = Array.from({ length: 9 }, (_, index) => {
  const position = orbitOrder.indexOf(index)
  return position < 0 ? null : position * 110
})
const pattern = computed(() => ({
  Drive: { delays: chevron, duration: 650, round: false },
  Dots: { delays: chevron, duration: 650, round: true },
  Orbit: { delays: orbit, duration: 950, round: false },
}[props.variant]))

const elapsed = ref('')
let elapsedTimer: ReturnType<typeof setInterval> | null = null
function timestamp(): number | null {
  if (typeof props.startedAt === 'number' && Number.isFinite(props.startedAt)) return props.startedAt
  if (typeof props.startedAt === 'string') {
    const value = Date.parse(props.startedAt)
    return Number.isFinite(value) ? value : null
  }
  return null
}
function updateElapsed(): void {
  const start = timestamp()
  if (start == null) {
    elapsed.value = ''
    return
  }
  const total = Math.max(0, (Date.now() - start) / 1000)
  elapsed.value = total < 60
    ? `${total.toFixed(1)}s`
    : `${Math.floor(total / 60)}m ${(total % 60).toFixed(1)}s`
}
onMounted(() => {
  updateElapsed()
  elapsedTimer = setInterval(updateElapsed, 100)
})
onBeforeUnmount(() => {
  if (elapsedTimer) clearInterval(elapsedTimer)
})
</script>

<template>
  <div class="loading-state" role="status" aria-live="polite" aria-atomic="true">
    <span class="loading-state__grid" :class="{ 'loading-state__grid--round': pattern.round }" aria-hidden="true">
      <i
        v-for="(delay, index) in pattern.delays"
        :key="index"
        :style="{
          opacity: delay === null ? .07 : .15,
          animation: delay === null ? 'none' : `loading-state-pixel ${pattern.duration}ms ease-in-out ${delay}ms infinite`,
        }"
      />
    </span>
    <span class="loading-state__label">{{ label || '正在处理' }}</span>
    <span v-if="elapsed" class="loading-state__elapsed">{{ elapsed }}</span>
  </div>
</template>

<style scoped>
.loading-state { display: inline-flex; width: fit-content; max-width: 100%; align-items: center; gap: 10px; color: var(--color-text-muted, #89837b); font-size: 13px; line-height: 20px; }
.loading-state__grid { display: grid; width: 15px; height: 15px; flex: 0 0 15px; grid-template-columns: repeat(3, 4px); grid-auto-rows: 4px; gap: 1.5px; }
.loading-state__grid i { width: 4px; height: 4px; border-radius: 1px; background: var(--color-text, #34312c); }
.loading-state__grid--round i { border-radius: 50%; }
.loading-state__label { overflow: hidden; min-width: 0; color: var(--color-text-secondary, #776e62); font-weight: 500; text-overflow: ellipsis; white-space: nowrap; background: linear-gradient(90deg, var(--color-text-muted, #89837b) 35%, var(--color-text, #34312c) 50%, var(--color-text-muted, #89837b) 65%); background-size: 200% 100%; background-clip: text; -webkit-text-fill-color: transparent; animation: loading-state-shimmer 1.4s linear infinite; }
.loading-state__elapsed { flex: none; color: var(--color-text-muted, #89837b); font-family: var(--font-mono, ui-monospace, monospace); font-size: 12px; font-variant-numeric: tabular-nums; }
@keyframes loading-state-pixel { 0% { opacity: 1; } 100% { opacity: .16; } }
@keyframes loading-state-shimmer { from { background-position: 100% 0; } to { background-position: 0 0; } }
@media (prefers-reduced-motion: reduce) {
  .loading-state__grid i, .loading-state__label { animation: none !important; }
  .loading-state__grid i { opacity: .45 !important; }
  .loading-state__label { background: none; -webkit-text-fill-color: currentColor; }
}
</style>
