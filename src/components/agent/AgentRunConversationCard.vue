<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { AgentRunControlSnapshot, AgentRunEvent } from '@/api/agentTask'
import type { AgentRunControlRequest } from './agentRunControlModel'
import { isAgentRunActive, latestAgentRunMessage, needsAgentRunAttention, summarizeAgentRun } from './agentRunEventModel'
import ThinkingLoader from './ThinkingLoader.vue'
import RunProcessPanel from './RunProcessPanel.vue'
import AgentRunControlPanel from './AgentRunControlPanel.vue'
import AgentRunTimeline from './AgentRunTimeline.vue'
import { canPauseTask, canResumeTask, controlRequest, statusLabel } from './agentRunControlModel'

const props = withDefaults(defineProps<{
  ownerKey: string
  sessionId: string
  runId: string
  run: AgentRunControlSnapshot | null
  fallbackStatus?: string
  events?: AgentRunEvent[]
  syncState?: 'idle' | 'loading' | 'syncing' | 'synced' | 'stale' | 'error'
  syncError?: string
  busy?: boolean
  controlError?: string
  saveState?: {
    contract_revision: number
    plan_version: number
    status: 'saving' | 'uncertain'
  } | null
  savedPlan?: AgentRunControlSnapshot['current_plan']
  interactive?: boolean
  showDiagnostics?: boolean
}>(), {
  fallbackStatus: '', events: () => [], syncState: 'idle', syncError: '', busy: false,
  controlError: '', saveState: null, savedPlan: null, interactive: false, showDiagnostics: false,
})

const emit = defineEmits<{
  loadHistory: [runId: string]
  control: [request: AgentRunControlRequest]
  resume: [request: { expected_revision: number }]
  save: [request: { contract_revision: number; plan_version: number }]
  refresh: [runId: string]
  readSavedPlan: [request: { plan_version: number }]
}>()

const disclosure = ref<HTMLDetailsElement | null>(null)
const expanded = ref(false)
const hasUserPreference = ref(false)
const summary = computed(() => summarizeAgentRun(props.run, props.fallbackStatus))
const authoritativeStatus = computed(() => props.run?.status || props.fallbackStatus)
const studentStatus = computed(() => {
  const status = authoritativeStatus.value
  const message = isAgentRunActive(status) ? latestAgentRunMessage(props.events) : ''
  if (message) return message
  if (status === 'planning') return '正在处理'
  if (status) return statusLabel(status)
  return props.syncState === 'loading' || props.syncState === 'syncing' ? '正在读取任务状态' : '任务状态待核实'
})
const studentLoaderStatus = computed(() => {
  const status = authoritativeStatus.value
  if (status === 'completed') return 'complete'
  if (status === 'failed' || status === 'unavailable') return 'failed'
  if (status === 'cancelled') return 'cancelled'
  if (needsAgentRunAttention(status) || ['partial', 'paused'].includes(status)) return 'waiting'
  if (isAgentRunActive(status)) return 'working'
  return 'idle'
})

function preferenceKey(): string {
  return `agent-run-details:${encodeURIComponent(props.ownerKey)}:${encodeURIComponent(props.sessionId)}:${encodeURIComponent(props.runId)}`
}

function defaultExpanded(): boolean {
  const status = props.run?.status || props.fallbackStatus
  return isAgentRunActive(status) || needsAgentRunAttention(status)
    || ['failed', 'partial', 'paused'].includes(status)
}

function restoreDisclosure(): void {
  hasUserPreference.value = false
  try {
    const preference = typeof window === 'undefined' ? null : window.sessionStorage.getItem(preferenceKey())
    if (preference === 'open' || preference === 'closed') {
      expanded.value = preference === 'open'
      hasUserPreference.value = true
      return
    }
  } catch { /* Storage can be disabled; the disclosure still works in memory. */ }
  expanded.value = defaultExpanded()
}

function onToggle(event: Event): void {
  const next = (event.currentTarget as HTMLDetailsElement).open
  if (next !== expanded.value) {
    expanded.value = next
    hasUserPreference.value = true
    try { window.sessionStorage.setItem(preferenceKey(), next ? 'open' : 'closed') } catch { /* Optional UI preference only. */ }
  }
  if (next && props.syncState !== 'synced' && props.syncState !== 'syncing' && props.syncState !== 'loading') {
    emit('loadHistory', props.runId)
  }
}

watch(() => [props.ownerKey, props.sessionId, props.runId] as const, restoreDisclosure, { immediate: true })
watch(() => props.run?.status || props.fallbackStatus, () => {
  if (!hasUserPreference.value) expanded.value = defaultExpanded()
})
</script>

<template>
  <template v-if="!showDiagnostics">
    <div class="agent-run-card__student">
      <ThinkingLoader :status="studentLoaderStatus" :label="studentStatus" size="sm" variant="plain" />
      <button v-if="interactive && run && canResumeTask(run)" type="button" :disabled="busy"
        @click="emit('resume', { expected_revision: run.current_contract_revision })">继续任务</button>
      <span v-if="controlError" role="alert">暂时无法继续，请稍后重试。</span>
    </div>
    <RunProcessPanel
      v-if="runId"
      :events="events"
      :sync-state="syncState"
      :auto-expand="needsAgentRunAttention(authoritativeStatus) || ['failed', 'partial', 'paused'].includes(authoritativeStatus)"
    />
  </template>
  <details
    v-else
    ref="disclosure"
    class="agent-run-card"
    :open="expanded"
    @toggle="onToggle"
  >
    <summary class="agent-run-card__summary">
      <span class="agent-run-card__indicator" :data-status="run?.status || fallbackStatus" aria-hidden="true" />
      <span class="agent-run-card__summary-text" role="status" aria-live="polite">{{ summary }}</span>
      <span class="agent-run-card__chevron" aria-hidden="true" />
    </summary>

    <div class="agent-run-card__body">
      <AgentRunTimeline
        compact
        :events="events"
        :run-id="runId"
        :sync-state="syncState"
        :sync-error="syncError"
      />
      <p v-if="syncState === 'idle' || syncState === 'loading' || syncState === 'syncing'"
        class="agent-run-card__sync" role="status">
        {{ syncState === 'idle' ? '展开后读取这次任务的执行记录' : '正在读取任务记录' }}
      </p>
      <p v-if="controlError" class="agent-run-card__control-error" role="alert">{{ controlError }}</p>
      <p v-if="run?.final_result_checkpoint" class="agent-run-card__checkpoint" role="status">
        任务在安全检查点暂停；恢复前会重新核对当前计划。
      </p>
      <div v-if="interactive && run && (canPauseTask(run) || canResumeTask(run))" class="agent-run-card__actions" aria-label="当前任务快捷操作">
        <button v-if="canPauseTask(run)" type="button" :disabled="busy"
          @click="emit('control', controlRequest(run, 'pause'))">暂停任务</button>
        <button v-else-if="canResumeTask(run)" type="button" :disabled="busy"
          @click="emit('resume', { expected_revision: run.current_contract_revision })">恢复任务</button>
      </div>
      <details v-if="run" class="agent-run-card__inspector">
        <summary>任务详情与操作<span>目标、计划与已保存版本</span></summary>
        <AgentRunControlPanel
        :run="run"
        :saved-plan="savedPlan"
        :busy="busy"
        :error="''"
        :save-state="saveState"
        :read-only="!interactive"
        :show-final-reply="false"
        :show-save-action="false"
        @control="emit('control', $event)"
        @resume="emit('resume', $event)"
        @save="emit('save', $event)"
        @refresh="emit('refresh', runId)"
        @read-saved-plan="emit('readSavedPlan', $event)"
        />
      </details>
      <button v-else type="button" class="agent-run-card__refresh" :disabled="syncState === 'loading' || syncState === 'syncing'"
        @click="emit('loadHistory', runId)">
        {{ syncState === 'error' || syncState === 'stale' ? '重新读取记录' : '读取执行记录' }}
      </button>
    </div>
  </details>
</template>

<style scoped>
.agent-run-card__student { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; min-height: 36px; color: var(--color-text-secondary, #776e62); font-size: 13px; }
.agent-run-card__student button { min-height: 36px; padding: 5px 12px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); color: inherit; font: inherit; cursor: pointer; }
.agent-run-card {
  min-width: 0;
  margin: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--color-text-primary, #3b352c);
}
.agent-run-card__summary {
  display: grid;
  grid-template-columns: 10px minmax(0, 1fr) 12px;
  align-items: center;
  gap: 10px;
  min-height: 38px;
  padding: 6px 8px;
  box-sizing: border-box;
  color: var(--color-text-secondary, #776e62);
  cursor: pointer;
  list-style: none;
}
.agent-run-card__summary::-webkit-details-marker { display: none; }
.agent-run-card__summary:hover { background: var(--chat-rail-bg, #f7f7f5); border-radius: 8px; }
.agent-run-card__summary:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: 2px; border-radius: 10px; }
.agent-run-card__indicator {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--color-primary, #bb664b);
}
.agent-run-card__indicator[data-status='completed'] { background: var(--color-success, #62806b); }
.agent-run-card__indicator[data-status='failed'] { background: var(--color-danger, #9a4336); }
.agent-run-card__indicator[data-status='partial'],
.agent-run-card__indicator[data-status='cancelled'],
.agent-run-card__indicator[data-status='paused'],
.agent-run-card__indicator[data-status='waiting_input'],
.agent-run-card__indicator[data-status='waiting_authorization'],
.agent-run-card__indicator[data-status='needs_reconciliation'] { background: var(--color-warning, #ad7741); }
.agent-run-card__summary-text { min-width: 0; overflow-wrap: anywhere; font-size: 13px; font-weight: 500; line-height: 1.5; }
.agent-run-card__chevron {
  width: 8px;
  height: 8px;
  border-right: 1.5px solid currentColor;
  border-bottom: 1.5px solid currentColor;
  transform: rotate(45deg) translateY(-2px);
  transition: transform 140ms ease;
}
.agent-run-card[open] .agent-run-card__chevron { transform: rotate(225deg) translate(-1px, -1px); }
.agent-run-card__body { display: grid; gap: 12px; padding: 8px 8px 12px; }
.agent-run-card__inspector { min-width: 0; border-top: 1px solid var(--color-border); }
.agent-run-card__inspector > summary { padding: 12px 0; font-size: 13px; cursor: pointer; }
.agent-run-card__inspector > summary span { margin-left: 10px; color: var(--color-text-muted); font-size: 12px; }
.agent-run-card__inspector > summary:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.agent-run-card__actions { display: flex; gap: 8px; }
.agent-run-card__actions button { min-height: 36px; padding: 6px 12px; border: 1px solid var(--color-border); border-radius: 8px; background: var(--color-surface); color: inherit; font: inherit; font-size: 13px; cursor: pointer; }
.agent-run-card__actions button:disabled { opacity: .55; cursor: not-allowed; }
.agent-run-card__actions button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.agent-run-card__sync { margin: 0; color: var(--color-text-secondary, #776e62); font-size: 12px; }
.agent-run-card__control-error { margin: 0; color: var(--color-danger, #9a4336); font-size: 12px; overflow-wrap: anywhere; }
.agent-run-card__checkpoint { margin: 0; padding: 9px 11px; border-radius: 8px; background: color-mix(in srgb, var(--color-warning, #ad7741) 10%, var(--color-surface, #fffdf8)); font-size: 12px; line-height: 1.5; }
.agent-run-card__refresh {
  justify-self: start;
  min-height: 42px;
  padding: 8px 12px;
  border: 1px solid var(--color-border, #ded8ce);
  border-radius: 8px;
  background: var(--color-surface, #fffdf8);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.agent-run-card__refresh:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: 2px; }
@media (max-width: 560px) {
  .agent-run-card__inspector > summary span { display: none; }
  .agent-run-card { margin-left: 0; }
  .agent-run-card__summary { grid-template-columns: 9px minmax(0, 1fr) 11px; gap: 8px; padding-inline: 10px; }
  .agent-run-card__body { padding: 0 9px 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .agent-run-card__chevron { transition: none; }
}
</style>
