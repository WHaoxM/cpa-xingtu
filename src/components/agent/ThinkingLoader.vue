<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'

export type ThinkingLoaderStatus = 'working' | 'complete' | 'failed' | 'cancelled' | 'waiting' | 'idle'

const props = withDefaults(defineProps<{
  label: string
  status?: ThinkingLoaderStatus
  size?: 'sm' | 'md'
  variant?: 'plain' | 'pill'
}>(), {
  status: 'working',
  size: 'md',
  variant: 'pill',
})

const statusIcon = computed(() => ({
  working: 'lucide:loader-circle',
  complete: 'lucide:circle-check',
  failed: 'lucide:circle-x',
  cancelled: 'lucide:circle-stop',
  waiting: 'lucide:circle-pause',
  idle: 'lucide:circle-help',
}[props.status] || 'lucide:circle-help'))
</script>

<template>
  <div
    class="thinking-loader"
    :class="[`thinking-loader--${size}`, `thinking-loader--${variant}`, `thinking-loader--${status}`]"
    :title="label"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    <span class="thinking-loader__mark" aria-hidden="true">
      <span v-if="status === 'working'" class="thinking-loader__rays">
        <i v-for="ray in 8" :key="ray" :style="{ '--ray': ray - 1 }" />
      </span>
      <Icon v-else :icon="statusIcon" :width="16" :height="16" />
    </span>
    <span class="thinking-loader__label">{{ label || '任务状态待核实' }}</span>
  </div>
</template>

<style scoped>
.thinking-loader {
  --loader-accent: #4e83e6;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  color: var(--color-text-secondary, #776e62);
  font-size: 13px;
  line-height: 1.5;
}
.thinking-loader--sm { gap: 7px; font-size: 12.5px; }
.thinking-loader--md { gap: 9px; font-size: 13px; }
.thinking-loader--pill {
  width: fit-content;
  padding: 5px 10px;
  border: 1px solid color-mix(in srgb, var(--loader-accent) 18%, var(--color-border, #e3e1dd));
  border-radius: 999px;
  background: color-mix(in srgb, var(--loader-accent) 5%, var(--color-surface, #fff));
}
.thinking-loader--plain { padding: 2px 0; }
.thinking-loader--working { --loader-accent: #4e83e6; }
.thinking-loader--complete { --loader-accent: var(--color-success, #4e8062); }
.thinking-loader--failed { --loader-accent: var(--color-danger, #ad4f43); }
.thinking-loader--cancelled,
.thinking-loader--waiting { --loader-accent: var(--color-warning, #a87539); }
.thinking-loader--idle { --loader-accent: var(--color-text-muted, #89837b); }
.thinking-loader__mark {
  display: grid;
  place-items: center;
  flex: 0 0 17px;
  width: 17px;
  height: 17px;
  color: var(--loader-accent);
}
.thinking-loader__rays {
  position: relative;
  width: 16px;
  height: 16px;
  animation: thinking-loader-rotate 2.4s linear infinite;
}
.thinking-loader__rays i {
  position: absolute;
  top: 50%;
  left: 50%;
  width: 2px;
  height: 4px;
  border-radius: 2px;
  background: currentColor;
  opacity: .22;
  transform: translate(-50%, -50%) rotate(calc(var(--ray) * 45deg)) translateY(-5.5px);
  animation: thinking-loader-ray 1.12s ease-in-out infinite;
  animation-delay: calc(var(--ray) * -0.14s);
}
.thinking-loader__label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.thinking-loader--working .thinking-loader__label {
  background: linear-gradient(100deg, currentColor 35%, color-mix(in srgb, var(--loader-accent) 75%, white) 50%, currentColor 65%);
  background-size: 220% 100%;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: thinking-loader-shimmer 2.2s ease-in-out infinite;
}
@keyframes thinking-loader-ray {
  0%, 100% { opacity: .22; }
  45% { opacity: .96; }
}
@keyframes thinking-loader-rotate { to { transform: rotate(360deg); } }
@keyframes thinking-loader-shimmer {
  0%, 100% { background-position: 100% 0; }
  50% { background-position: -100% 0; }
}
@media (prefers-reduced-motion: reduce) {
  .thinking-loader__rays,
  .thinking-loader__rays i,
  .thinking-loader--working .thinking-loader__label { animation: none; }
  .thinking-loader__rays i { opacity: .7; }
  .thinking-loader--working .thinking-loader__label { background: none; -webkit-text-fill-color: currentColor; }
}
</style>
