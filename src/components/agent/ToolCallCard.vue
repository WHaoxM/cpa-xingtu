<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Icon } from '@iconify/vue'
import type { AIToolCall } from '@/types'

const props = defineProps<{
  tool: AIToolCall | Record<string, unknown>
  presentation?: 'student'
}>()

const detailsId = useId()
const expanded = ref(false)

// ui_view 契约：公屏只投影产品化摘要与状态，不展开工具函数参数、task_id 或原始结果。
const normalized = computed<Pick<AIToolCall, 'status' | 'summary'>>(() => {
  const row = props.tool as Record<string, unknown>
  return {
    status: row.status === 'running' || row.status === 'error' || row.status === 'done' || row.status === 'needs_input' || row.status === 'partial' || row.status === 'unknown'
      ? row.status
      : row.status === 'failed' ? 'error' : 'unknown',
    summary: row.summary ? String(row.summary) : undefined,
  }
})

const statusLabel = computed(() => {
  if (normalized.value.status === 'running') return '运行中'
  if (normalized.value.status === 'error') return '失败'
  if (normalized.value.status === 'needs_input') return '待用户确认'
  if (normalized.value.status === 'partial') return '部分完成'
  if (normalized.value.status === 'unknown') return '待核验'
  return '已完成'
})
const statusIcon = computed(() => ({
  running: 'lucide:loader-circle',
  error: 'lucide:circle-x',
  needs_input: 'lucide:circle-help',
  partial: 'lucide:triangle-alert',
  unknown: 'lucide:circle-help',
  done: 'lucide:circle-check',
}[normalized.value.status || 'unknown']))
const displaySummary = computed(() => normalized.value.summary || (props.presentation === 'student'
  ? ({ running: '正在处理这一步', error: '这一步未能完成', needs_input: '这一步需要你的回应', partial: '这一步只完成了一部分', unknown: '这一步的处理结果尚未确认', done: '这一步已完成' }[normalized.value.status || 'unknown'])
  : '已处理'))
</script>

<template>
  <div class="tool-card" :class="[`tool-card--${normalized.status || 'unknown'}`, { 'tool-card--student': presentation === 'student' }]" :data-status="normalized.status">
    <button
      type="button"
      class="tool-card__head"
      :aria-expanded="expanded"
      :aria-controls="detailsId"
      @click="expanded = !expanded"
    >
      <span class="tool-card__tool-icon" aria-hidden="true"><Icon icon="lucide:wrench" :width="15" /></span>
      <span class="tool-card__name">处理步骤</span>
      <span class="tool-card__summary" :title="displaySummary">{{ displaySummary }}</span>
      <span class="tool-card__status" :data-status="normalized.status" role="status">
        <Icon class="tool-card__status-icon" :icon="statusIcon" :width="14" aria-hidden="true" />
        {{ statusLabel }}
      </span>
      <Icon class="tool-card__chevron" icon="lucide:chevron-down" :width="14" aria-hidden="true" />
    </button>
    <div :id="detailsId" class="tool-card__details" :class="{ 'is-open': expanded }" :aria-hidden="!expanded" :inert="!expanded">
      <div class="tool-card__clip">
        <div class="tool-card__detail-content">
          <p>{{ displaySummary }}</p>
          <span>仅展示已确认可公开的处理摘要。</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tool-card {
  min-width: 0;
  overflow: hidden;
  border: 0;
  border-radius: 10px;
  background: var(--color-surface, #fff);
  box-shadow: 0 0 0 .5px var(--color-border, rgba(0, 0, 0, .07)), 0 1px 2px rgb(0 0 0 / 5%);
  color: var(--color-text-secondary, #776e62);
  font-size: 12.5px;
  line-height: 1.5;
}
.tool-card__head {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 44px;
  gap: 9px;
  padding: 0 12px;
  border: 0;
  border-radius: inherit;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color 150ms ease;
}
.tool-card__head:hover { background: color-mix(in srgb, var(--color-text, #34312c) 2%, transparent); }
.tool-card__head:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: -2px; }
.tool-card__tool-icon { display: grid; width: 16px; height: 16px; flex: 0 0 16px; place-items: center; color: var(--color-text-muted, #89837b); }
.tool-card__name { flex: 0 0 auto; color: var(--color-text-muted, #89837b); font-size: 11px; font-weight: 500; white-space: nowrap; }
.tool-card__summary { flex: 1; min-width: 0; overflow: hidden; color: var(--color-text, #34312c); text-overflow: ellipsis; white-space: nowrap; }
.tool-card__status { display: inline-flex; align-items: center; flex: 0 0 auto; gap: 5px; color: var(--color-text-muted, #89837b); font-size: 11px; white-space: nowrap; }
.tool-card__status-icon { display: block; flex: 0 0 auto; }
.tool-card--running .tool-card__status-icon { color: var(--color-primary, #bb664b); animation: tool-card-spin 1.3s linear infinite; }
.tool-card--done .tool-card__status-icon { color: var(--color-success, #4e8062); }
.tool-card--error .tool-card__status-icon { color: var(--color-danger, #ad4f43); }
.tool-card--partial .tool-card__status-icon,
.tool-card--needs_input .tool-card__status-icon { color: var(--color-warning, #a87539); }
.tool-card__chevron { flex: 0 0 auto; color: var(--color-text-muted, #89837b); transition: transform 300ms cubic-bezier(.22, 1, .36, 1); }
.tool-card__head[aria-expanded='true'] .tool-card__chevron { transform: rotate(180deg); }
.tool-card__details { display: grid; grid-template-rows: 0fr; opacity: 0; transition: grid-template-rows 380ms cubic-bezier(.22, 1, .36, 1), opacity 240ms ease; }
.tool-card__details.is-open { grid-template-rows: 1fr; opacity: 1; }
.tool-card__clip { min-height: 0; overflow: hidden; }
.tool-card__detail-content { display: grid; gap: 4px; padding: 10px 14px 12px; border-top: .5px solid var(--color-border, rgba(0, 0, 0, .07)); }
.tool-card__detail-content p { margin: 0; color: var(--color-text, #34312c); font-size: 12px; line-height: 1.6; overflow-wrap: anywhere; }
.tool-card__detail-content span { color: var(--color-text-muted, #89837b); font-size: 10.5px; }
@keyframes tool-card-spin { to { transform: rotate(360deg); } }
@media (pointer: coarse) { .tool-card__head { min-height: 52px; } }
@media (prefers-reduced-motion: reduce) {
  .tool-card__head, .tool-card__chevron, .tool-card__details { transition: none; }
  .tool-card--running .tool-card__status-icon { animation: none; }
}
</style>
