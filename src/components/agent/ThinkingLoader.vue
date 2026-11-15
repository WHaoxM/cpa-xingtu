<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'

export type ThinkingLoaderStatus = 'working' | 'complete' | 'failed' | 'cancelled' | 'waiting' | 'idle'

const props = withDefaults(defineProps<{
  label?: string
  status?: ThinkingLoaderStatus
  phases?: string[]
  interval?: number
  phase?: number
  loop?: boolean
  done?: boolean
  doneLabel?: string | ((seconds: number) => string)
  startedAt?: number | string | null
  durationMs?: number | null
  size?: 'sm' | 'md'
  variant?: 'plain' | 'pill'
}>(), {
  label: '正在处理',
  status: 'working',
  phases: () => [],
  interval: 2200,
  loop: false,
  doneLabel: undefined,
  startedAt: null,
  durationMs: null,
  size: 'md',
  variant: 'pill',
})

const localPhase = ref(0)
const elapsedMs = ref(0)
const clock = ref<ReturnType<typeof setInterval> | null>(null)
const phaseTimer = ref<ReturnType<typeof setInterval> | null>(null)
const phases = computed(() => props.phases.map(value => String(value ?? '')).filter(Boolean))
const phaseIndex = computed(() => {
  if (props.phase !== undefined && Number.isFinite(props.phase)) {
    return Math.min(Math.max(Math.floor(props.phase), 0), Math.max(0, phases.value.length - 1))
  }
  return Math.min(localPhase.value, Math.max(0, phases.value.length - 1))
})
const isDone = computed(() => props.done === true || props.status === 'complete')
const startedAtMs = computed(() => {
  if (typeof props.startedAt === 'number' && Number.isFinite(props.startedAt)) return props.startedAt
  if (typeof props.startedAt === 'string') {
    const parsed = Date.parse(props.startedAt)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
})
const effectiveLabel = computed(() => {
  if (isDone.value && props.doneLabel !== undefined && props.durationMs != null && props.durationMs >= 0) {
    const seconds = Math.max(1, Math.round(props.durationMs / 1000))
    return typeof props.doneLabel === 'function' ? props.doneLabel(seconds) : props.doneLabel
  }
  return phases.value[phaseIndex.value] || props.label || '正在处理'
})
const timerLabel = computed(() => {
  const ms = isDone.value && props.durationMs != null ? props.durationMs : elapsedMs.value
  if (startedAtMs.value == null && !(isDone.value && props.durationMs != null)) return ''
  if (ms < 60_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)}s`
  const seconds = Math.floor(ms / 1000)
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`
  const hours = Math.floor(seconds / 3600)
  return `${hours}h ${String(Math.floor(seconds / 60) % 60).padStart(2, '0')}m`
})
const icon = computed(() => ({
  failed: 'lucide:circle-x',
  cancelled: 'lucide:circle-stop',
  waiting: 'lucide:circle-pause',
  idle: 'lucide:circle-help',
} as Partial<Record<ThinkingLoaderStatus, string>>)[props.status])
const activeStatus = computed(() => props.status === 'working')
const root = ref<HTMLElement | null>(null)
const textBox = ref<HTMLElement | null>(null)
const currentLabel = ref<HTMLElement | null>(null)
const measuredWidth = ref<number | null>(null)
const outgoingLabel = ref('')
const labelRevision = ref(0)
let labelTransitionTimer: ReturnType<typeof setTimeout> | null = null
let resizeObserver: ResizeObserver | null = null

function measureLabel(): void {
  const text = currentLabel.value
  if (!text) return
  measuredWidth.value = text.scrollWidth + 1
}

watch(effectiveLabel, (label, previous) => {
  if (label !== previous) {
    outgoingLabel.value = previous
    labelRevision.value += 1
    if (labelTransitionTimer) clearTimeout(labelTransitionTimer)
    labelTransitionTimer = setTimeout(() => {
      outgoingLabel.value = ''
      labelTransitionTimer = null
    }, 420)
  }
  requestAnimationFrame(measureLabel)
}, { flush: 'post' })

watch(() => [props.status, startedAtMs.value, props.durationMs] as const, ([status, startedAt, duration]) => {
  if (clock.value) clearInterval(clock.value)
  clock.value = null
  if (status === 'working' && startedAt != null) {
    const update = () => { elapsedMs.value = Math.max(0, Date.now() - startedAt) }
    update()
    clock.value = setInterval(update, 100)
  } else if (duration != null && duration >= 0) {
    elapsedMs.value = duration
  }
}, { immediate: true })

watch(() => [activeStatus.value, props.phase, phases.value.length, props.interval, props.loop] as const,
  ([working, controlled, count, interval, loop]) => {
    if (phaseTimer.value) clearInterval(phaseTimer.value)
    phaseTimer.value = null
    localPhase.value = 0
    if (!working || controlled !== undefined || count < 2) return
    const period = Number.isFinite(interval) && interval > 0 ? Math.max(200, interval) : 2200
    phaseTimer.value = setInterval(() => {
      if (localPhase.value + 1 < count) localPhase.value += 1
      else if (loop) localPhase.value = 0
    }, period)
  }, { immediate: true })

onMounted(() => {
  measureLabel()
  if (root.value?.parentElement && typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(measureLabel)
    resizeObserver.observe(root.value.parentElement)
  }
})

onBeforeUnmount(() => {
  if (clock.value) clearInterval(clock.value)
  if (phaseTimer.value) clearInterval(phaseTimer.value)
  if (labelTransitionTimer) clearTimeout(labelTransitionTimer)
  resizeObserver?.disconnect()
})
</script>

<template>
  <span
    ref="root"
    class="thinking-loader"
    :class="[`thinking-loader--${size}`, `thinking-loader--${variant}`, `thinking-loader--${status}`]"
    :data-done="isDone || undefined"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    <span class="thinking-loader__icon" aria-hidden="true">
      <svg v-if="activeStatus && !isDone" class="thinking-loader__spinner" viewBox="0 0 16 16">
        <line v-for="ray in 8" :key="ray" x1="8" y1="1.75" x2="8" y2="4.75" :transform="`rotate(${(ray - 1) * 45} 8 8)`" :style="{ animationDelay: `${(ray - 9) * 100}ms` }" />
      </svg>
      <svg v-else-if="isDone" class="thinking-loader__done" viewBox="0 0 16 16"><path d="M3.5 8.4 6.6 11.3 12.5 4.9" pathLength="1" /></svg>
      <Icon v-else-if="icon" :icon="icon" :width="16" :height="16" />
      <Icon v-else :icon="'lucide:loader-circle'" :width="16" :height="16" />
    </span>
    <span ref="textBox" class="thinking-loader__text" :style="measuredWidth == null ? undefined : { width: `${measuredWidth}px` }">
      <span v-if="outgoingLabel" class="thinking-loader__label thinking-loader__label--outgoing" aria-hidden="true" dir="auto">{{ outgoingLabel }}</span>
      <span
        :key="labelRevision"
        ref="currentLabel"
        class="thinking-loader__label"
        :class="{ 'thinking-loader__label--entering': !!outgoingLabel }"
        :title="effectiveLabel"
        dir="auto"
      >{{ effectiveLabel }}</span>
    </span>
    <span v-if="timerLabel" class="thinking-loader__timer" aria-label="处理耗时">{{ timerLabel }}</span>
  </span>
</template>

<style scoped>
.thinking-loader {
  --loader-ink: var(--color-text, rgba(0, 0, 0, .88));
  --loader-muted: var(--color-text-muted, rgba(0, 0, 0, .56));
  --loader-accent: #0060e2;
  --loader-line: var(--color-border, rgba(0, 0, 0, .07));
  display: inline-flex;
  align-items: center;
  gap: 6px;
  box-sizing: border-box;
  height: 32px;
  max-width: 100%;
  padding: 0 10px 0 8px;
  border-radius: 8px;
  background: var(--color-surface, #fff);
  box-shadow: 0 0 0 .5px var(--loader-line), 0 1px 2px rgb(0 0 0 / 5%);
  color: var(--loader-muted);
  font-family: var(--font-ui, ui-sans-serif, system-ui, sans-serif);
  font-size: 13px;
  font-weight: 500;
  line-height: 20px;
  letter-spacing: -.003em;
  vertical-align: middle;
  -webkit-font-smoothing: antialiased;
  overflow: hidden;
}
.thinking-loader--sm { height: 26px; gap: 5px; padding: 0 8px 0 6px; border-radius: 6px; font-size: 12px; line-height: 16px; }
.thinking-loader--plain { height: auto; padding: 0; background: transparent; box-shadow: none; }
.thinking-loader--complete { --loader-accent: var(--color-success, #168a52); --loader-muted: var(--color-text, rgba(0, 0, 0, .78)); }
.thinking-loader--failed { --loader-accent: var(--color-danger, #d13b31); }
.thinking-loader--cancelled, .thinking-loader--waiting { --loader-accent: var(--color-warning, #a87539); }
.thinking-loader--idle { --loader-accent: var(--color-text-muted, #89837b); }
.thinking-loader__icon { position: relative; display: grid; width: 16px; height: 16px; flex: 0 0 16px; place-items: center; color: var(--loader-accent); }
.thinking-loader__icon svg { display: block; width: 100%; height: 100%; overflow: visible; }
.thinking-loader__spinner { animation: thinking-loader-spin 900ms linear infinite; }
.thinking-loader__spinner line { stroke: var(--loader-accent); stroke-width: 1.1; stroke-linecap: round; opacity: .2; animation: thinking-loader-ray 800ms linear infinite; }
.thinking-loader__done { fill: none; stroke: var(--loader-accent); stroke-width: 1.2; stroke-linecap: round; stroke-linejoin: round; }
.thinking-loader__done path { stroke-dasharray: 1; stroke-dashoffset: 1; animation: thinking-loader-draw 360ms cubic-bezier(.22, 1, .36, 1) 120ms forwards; }
.thinking-loader__text { position: relative; display: block; min-width: 0; height: 20px; overflow: hidden; transition: width 460ms cubic-bezier(.22, 1, .36, 1); }
.thinking-loader--sm .thinking-loader__text { height: 16px; }
.thinking-loader__label { position: absolute; inset: 0 auto auto 0; display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.thinking-loader__label--entering { animation: thinking-loader-label-in 360ms cubic-bezier(.22, 1, .36, 1) both; }
.thinking-loader__label--outgoing { animation: thinking-loader-label-out 300ms cubic-bezier(.22, 1, .36, 1) both; }
.thinking-loader--working:not([data-done]) .thinking-loader__label { background: linear-gradient(90deg, currentColor 35%, var(--loader-ink) 50%, currentColor 65%); background-size: 300% 100%; background-clip: text; -webkit-text-fill-color: transparent; animation: thinking-loader-shine 1.6s linear infinite; }
.thinking-loader--working:not([data-done]) .thinking-loader__label--entering { animation: thinking-loader-label-in 360ms cubic-bezier(.22, 1, .36, 1) both, thinking-loader-shine 1.6s linear infinite; }
.thinking-loader--working:not([data-done]) .thinking-loader__label--outgoing { animation: thinking-loader-label-out 300ms cubic-bezier(.22, 1, .36, 1) both; }
.thinking-loader__timer { flex: none; color: var(--color-text-muted, rgba(0, 0, 0, .42)); font-family: var(--font-mono, ui-monospace, monospace); font-size: 11px; font-variant-numeric: tabular-nums; white-space: nowrap; }
@keyframes thinking-loader-spin { to { transform: rotate(360deg); } }
@keyframes thinking-loader-ray { 0% { opacity: 1; } 100% { opacity: .2; } }
@keyframes thinking-loader-draw { to { stroke-dashoffset: 0; } }
@keyframes thinking-loader-shine { from { background-position: 100% 0; } to { background-position: 0 0; } }
@keyframes thinking-loader-label-in { from { opacity: 0; filter: blur(4px); transform: translateY(8px); } to { opacity: 1; filter: blur(0); transform: translateY(0); } }
@keyframes thinking-loader-label-out { to { opacity: 0; filter: blur(4px); transform: translateY(-8px); } }
@media (prefers-reduced-motion: reduce) {
  .thinking-loader *, .thinking-loader *::after { animation-duration: 1ms !important; animation-delay: 0ms !important; animation-iteration-count: 1 !important; transition-duration: 1ms !important; }
  .thinking-loader__spinner line { opacity: .6; }
  .thinking-loader__label { -webkit-text-fill-color: currentColor; }
  .thinking-loader__done path { stroke-dashoffset: 0; }
}
</style>
