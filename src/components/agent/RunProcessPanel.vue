<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AgentRunEvent } from '@/api/agentTask'
import { toAgentRunTimelineItem, type AgentRunTimelineItem } from './agentRunEventModel'

const props = withDefaults(defineProps<{
  events: AgentRunEvent[]
  syncState: 'idle' | 'loading' | 'syncing' | 'synced' | 'stale' | 'error'
  autoExpand?: boolean
}>(), { autoExpand: false })

const expanded = ref(props.autoExpand)
const hasUserPreference = ref(false)
const items = computed<AgentRunTimelineItem[]>(() => {
  const seen = new Set<number>()
  return [...props.events]
    .sort((left, right) => left.event_seq - right.event_seq)
    .filter(event => {
      if (!Number.isInteger(event.event_seq) || event.event_seq <= 0 || seen.has(event.event_seq)) return false
      seen.add(event.event_seq)
      return true
    })
    .map(event => toAgentRunTimelineItem(event))
    .filter((item): item is AgentRunTimelineItem => item !== null)
})

watch(() => props.autoExpand, value => {
  if (!hasUserPreference.value) expanded.value = value
})

function onToggle(event: Event): void {
  expanded.value = (event.currentTarget as HTMLDetailsElement).open
  hasUserPreference.value = true
}

function eventTime(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
</script>

<template>
  <details
    class="run-process"
    :open="expanded"
    @toggle="onToggle"
  >
    <summary class="run-process__summary">
      <span class="run-process__chevron" aria-hidden="true" />
      <span class="run-process__title">处理过程</span>
      <span v-if="items.length" class="run-process__count">{{ items.length }} 条公开进展</span>
    </summary>

    <div class="run-process__body">
      <p v-if="syncState === 'loading' || syncState === 'syncing'" class="run-process__sync" role="status">
        正在同步公开进展
      </p>
      <p v-else-if="syncState === 'stale' || syncState === 'error'" class="run-process__sync" role="status">
        连接暂时中断；保留最近已读取的进展。
      </p>
      <p v-else-if="syncState === 'synced'" class="run-process__sync">已同步</p>

      <TransitionGroup v-if="items.length" name="run-process-row" tag="ol" class="run-process__list">
        <li v-for="item in items" :key="item.id" class="run-process__item" :data-tone="item.tone">
          <span class="run-process__mark" aria-hidden="true" />
          <div class="run-process__content">
            <div class="run-process__line">
              <strong>{{ item.title }}</strong>
              <time v-if="eventTime(item.occurredAt)" :datetime="item.occurredAt">{{ eventTime(item.occurredAt) }}</time>
            </div>
            <p v-if="item.detail">{{ item.detail }}</p>
          </div>
        </li>
      </TransitionGroup>
      <p v-else-if="syncState !== 'loading' && syncState !== 'syncing'" class="run-process__empty">
        暂无可展示的公开进展。
      </p>
    </div>
  </details>
</template>

<style scoped>
.run-process {
  min-width: 0;
  border: 1px solid var(--color-border, #ded8ce);
  border-radius: 11px;
  background: color-mix(in srgb, var(--color-surface, #fff) 82%, var(--chat-rail-bg, #f7f6f3));
  color: var(--color-text, #34312c);
}
.run-process__summary {
  display: flex;
  align-items: center;
  gap: 9px;
  min-height: 40px;
  padding: 7px 11px;
  cursor: pointer;
  list-style: none;
}
.run-process__summary::-webkit-details-marker { display: none; }
.run-process__summary:hover { background: color-mix(in srgb, var(--color-primary, #bb664b) 4%, transparent); border-radius: inherit; }
.run-process__summary:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: 2px; border-radius: 10px; }
.run-process__chevron {
  flex: 0 0 7px;
  width: 7px;
  height: 7px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(-45deg);
  transition: transform 160ms ease;
}
.run-process[open] .run-process__chevron { transform: rotate(45deg) translateY(-2px); }
.run-process__title { font-size: 13px; font-weight: 600; }
.run-process__count { margin-left: auto; color: var(--color-text-muted, #89837b); font-size: 11px; white-space: nowrap; }
.run-process__body { padding: 0 12px 12px; }
.run-process__sync,
.run-process__empty { margin: 2px 0 8px; color: var(--color-text-muted, #89837b); font-size: 12px; line-height: 1.5; }
.run-process__list { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.run-process__item { position: relative; display: grid; grid-template-columns: 12px minmax(0, 1fr); gap: 9px; padding: 0 0 11px; }
.run-process__item::before { position: absolute; top: 9px; bottom: 0; left: 5px; width: 1px; background: var(--color-border, #ded8ce); content: ''; }
.run-process__item:last-child { padding-bottom: 0; }
.run-process__item:last-child::before { display: none; }
.run-process__mark { z-index: 1; width: 9px; height: 9px; margin-top: 4px; border: 1.5px solid var(--color-border-strong, #aaa59b); border-radius: 50%; background: var(--color-surface, #fff); }
.run-process__item[data-tone='success'] .run-process__mark { border-color: var(--color-success, #62806b); background: var(--color-success, #62806b); }
.run-process__item[data-tone='warning'] .run-process__mark { border-color: var(--color-warning, #ad7741); }
.run-process__item[data-tone='error'] .run-process__mark { border-color: var(--color-danger, #9a4336); background: var(--color-danger, #9a4336); }
.run-process__content { min-width: 0; }
.run-process__line { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.run-process__line strong { min-width: 0; overflow-wrap: anywhere; font-size: 12px; font-weight: 550; line-height: 1.5; }
.run-process__line time { flex: none; color: var(--color-text-muted, #89837b); font-size: 11px; font-variant-numeric: tabular-nums; }
.run-process__content p { margin: 3px 0 0; color: var(--color-text-secondary, #776e62); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.run-process-row-enter-active,
.run-process-row-leave-active,
.run-process-row-move { transition: opacity 160ms ease, transform 160ms ease; }
.run-process-row-enter-from { opacity: 0; transform: translateY(4px); }
.run-process-row-leave-to { opacity: 0; transform: translateY(-3px); }
@media (max-width: 560px) {
  .run-process__body { padding-right: 9px; padding-left: 9px; }
  .run-process__line { gap: 6px; }
}
@media (prefers-reduced-motion: reduce) {
  .run-process__chevron,
  .run-process-row-enter-active,
  .run-process-row-leave-active,
  .run-process-row-move { transition: none; }
  .run-process-row-enter-from,
  .run-process-row-leave-to { transform: none; }
}
</style>
