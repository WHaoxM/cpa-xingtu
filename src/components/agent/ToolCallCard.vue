<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import type { AIToolCall } from '@/types'

const props = defineProps<{
  tool: AIToolCall | Record<string, unknown>
  presentation?: 'student'
}>()

// ui_view 契约（docs/frontend/cpa-xingtu/contracts/ai-assistant-materials.md §4）：
// 零字段渲染 —— 不暴露工具函数名 / 参数 / task_id / result_preview，只渲染产品化摘要与状态。
const normalized = computed<AIToolCall>(() => {
  const row = props.tool as Record<string, unknown>
  return {
    name: String(row.name || row.tool_name || row.tool || 'tool'),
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
  <div class="tool-card" :class="[`tool-card--${normalized.status || 'unknown'}`, { 'tool-card--student': presentation === 'student' }]">
    <div class="tool-card__head">
      <Icon class="tool-card__icon" :icon="statusIcon" :width="15" aria-hidden="true" />
      <span class="tool-card__summary">{{ displaySummary }}</span>
      <span class="tool-card__status">{{ statusLabel }}</span>
    </div>
  </div>
</template>

<style scoped>
.tool-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid var(--color-border, #e3e1dd);
  border-radius: 12px;
  padding: 9px 12px;
  background: color-mix(in srgb, var(--color-surface, #fff) 94%, var(--color-text, #34312c) 6%);
  color: var(--color-text-secondary, #776e62);
  font-size: 12.5px;
  line-height: 1.5;
}

.tool-card--error {
  border-color: color-mix(in srgb, var(--color-danger, #ad4f43) 28%, var(--color-border, #e3e1dd));
  background: color-mix(in srgb, var(--color-danger, #ad4f43) 6%, var(--color-surface, #fff));
}

.tool-card--partial,
.tool-card--needs_input {
  border-color: color-mix(in srgb, var(--color-warning, #a87539) 28%, var(--color-border, #e3e1dd));
  background: color-mix(in srgb, var(--color-warning, #a87539) 6%, var(--color-surface, #fff));
}

.tool-card--running {
  border-color: color-mix(in srgb, var(--color-primary, #bb664b) 25%, var(--color-border, #e3e1dd));
  background: color-mix(in srgb, var(--color-primary, #bb664b) 5%, var(--color-surface, #fff));
}

.tool-card__head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.tool-card__summary {
  color: var(--color-text, #34312c);
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.tool-card__status {
  flex-shrink: 0;
  color: var(--color-text-muted, #89837b);
  font-size: 12px;
}
.tool-card__icon { flex: 0 0 auto; color: var(--color-text-muted, #89837b); }
.tool-card--running .tool-card__icon { color: var(--color-primary, #bb664b); animation: tool-card-spin 1.3s linear infinite; }
.tool-card--done .tool-card__icon { color: var(--color-success, #4e8062); }
.tool-card--error .tool-card__icon { color: var(--color-danger, #ad4f43); }
.tool-card--partial .tool-card__icon,
.tool-card--needs_input .tool-card__icon { color: var(--color-warning, #a87539); }
.tool-card--student { border: 0; border-radius: 0; padding: 8px 0; background: transparent; }
.tool-card--student .tool-card__head { width: 100%; align-items: flex-start; }
.tool-card--student .tool-card__summary { font-size: 14px; line-height: 1.75; overflow-wrap: anywhere; }
.tool-card--student .tool-card__status { padding-top: 2px; }
@keyframes tool-card-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .tool-card--running .tool-card__icon { animation: none; } }
</style>
