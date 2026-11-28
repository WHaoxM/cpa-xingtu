import type { AgentRunControlSnapshot, ConversationInputReceipt, InteractionAnswer, RunInteraction } from '../../../../src/api/agentTask'
import { canPauseTask, canResumeTask, canReviseTask, controlRequest } from '../../../../src/components/agent/agentRunControlModel'
import { cpaWorkbenchApi } from './session-api'

const waiting = new Set(['waiting_input', 'waiting_authorization'])
const cannotStop = new Set(['completed', 'failed', 'cancelled', 'partial', 'needs_reconciliation', 'cancel_requested'])

type Control = 'pause' | 'resume' | 'stop'
type RunWithSession = AgentRunControlSnapshot & { session_id?: string }
export type TaskRevision =
  | { kind: 'goal'; value: string }
  | { kind: 'addConstraint'; value: string }
  | { kind: 'replaceConstraint'; previous: string; value: string }

async function operationKey(prefix: string, body: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(body))
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('')
  return `${prefix}-${digest}`
}

function matchesSession(run: RunWithSession, sessionId: string, runId: string) {
  return run.run_id === runId && run.session_id === sessionId
}

export function controlsFor(run: AgentRunControlSnapshot) {
  const revision = !!run.task_contract && Number.isSafeInteger(run.current_contract_revision)
  const open = revision && !run.cancel_requested && !cannotStop.has(run.status)
  return {
    pause: open && canPauseTask(run),
    resume: open && canResumeTask(run),
    stop: open,
    revise: open && run.task_contract?.revision === run.current_contract_revision && canReviseTask(run),
  }
}

function interactionMatches(row: RunInteraction, run: AgentRunControlSnapshot, sessionId: string) {
  return row.session_id === sessionId && row.run_id === run.run_id &&
    row.contract_revision === run.current_contract_revision && row.plan_version === run.current_plan_version &&
    (row.kind === 'question' || (row.kind === 'resume_confirmation' && row.plan_version === 0 &&
      /^task_[a-f0-9]{12,32}$/.test(row.request.task_id ?? '')) ||
     (row.kind === 'plan_review' && !!row.plan_sha256 && !!run.current_plan &&
      run.current_plan.plan_sha256 === row.plan_sha256 && run.current_plan.plan_version === row.plan_version &&
      run.current_plan.steps.every(step => step.status === 'pending')))
}

export async function readExecution(sessionId: string, signal?: AbortSignal, snapshot?: ConversationInputReceipt) {
  const { task, run } = snapshot ?? await cpaWorkbenchApi.readInputs(sessionId, signal)
  signal?.throwIfAborted()
  const lastStatus = task.turns?.find(turn => turn.run_id === task.last_run_id)?.status
  const inboxSize = task.inbox?.length ?? 0
  const baseline = {
    run: null, status: lastStatus, pending: null, inboxSize,
    queuePaused: task.queue_paused === true, taskRevision: task.revision,
  }
  if (!task.active_run_id) return baseline
  if (!run || !matchesSession(run, sessionId, task.active_run_id)) {
    throw new Error('当前任务身份尚不能核实。')
  }
  if (!waiting.has(run.status)) return { ...baseline, run, status: run.status }
  const detail = await cpaWorkbenchApi.readInteractions(run.run_id, signal)
  signal?.throwIfAborted()
  if (!matchesSession(detail.run, sessionId, run.run_id)) throw new Error('任务交互与当前会话不一致。')
  const pending = waiting.has(detail.run.status) && !detail.run.cancel_requested && !detail.run.pause_requested
    ? detail.interactions.find(row => row.status === 'pending' && interactionMatches(row, detail.run, sessionId))
    : undefined
  return { ...baseline, run: detail.run, status: detail.run.status, pending: pending ?? null }
}

async function requireSameRun(sessionId: string, shown: AgentRunControlSnapshot) {
  const { task, run } = await cpaWorkbenchApi.readInputs(sessionId)
  if (!run || task.active_run_id !== shown.run_id || !matchesSession(run, sessionId, shown.run_id) ||
      run.current_contract_revision !== shown.current_contract_revision) {
    throw new Error('任务已在另一处更新，未发送操作。')
  }
  return run
}

export async function controlExecution(sessionId: string, shown: AgentRunControlSnapshot, intent: Control, signal: AbortSignal) {
  const run = await requireSameRun(sessionId, shown)
  signal.throwIfAborted()
  if (!controlsFor(run)[intent]) throw new Error('当前状态已不支持该操作。')
  switch (intent) {
    case 'pause': return cpaWorkbenchApi.pause(run.run_id, run.current_contract_revision)
    case 'resume': return cpaWorkbenchApi.resume(run.run_id, run.current_contract_revision)
    case 'stop': return cpaWorkbenchApi.stop(run.run_id, run.current_contract_revision,
      `harness-cancel-${run.run_id}-${run.current_contract_revision}`)
  }
}

export async function reviseExecution(sessionId: string, shown: AgentRunControlSnapshot, edit: TaskRevision, signal: AbortSignal) {
  const run = await requireSameRun(sessionId, shown)
  signal.throwIfAborted()
  const contract = run.task_contract
  if (!contract || !controlsFor(run).revise) throw new Error('当前任务不能修订。')
  const value = edit.value.trim()
  const limit = edit.kind === 'goal' ? 2000 : 1000
  if (!value || value.length > limit || value.includes('\x00')) throw new Error('修订内容不符合长度要求。')
  if ((edit.kind === 'goal' && value === contract.goal) ||
      (edit.kind !== 'goal' && contract.constraints.includes(value)) ||
      (edit.kind === 'replaceConstraint' && !contract.constraints.includes(edit.previous)) ||
      (edit.kind === 'addConstraint' && contract.constraints.length >= 64)) {
    throw new Error('当前契约没有对应可保存的变更。')
  }
  const body = edit.kind === 'goal' ? controlRequest(run, 'revise_goal', { goal: value })
    : edit.kind === 'addConstraint' ? controlRequest(run, 'supplement', { add_constraints: [value] })
      : controlRequest(run, 'supplement', { constraint_updates: [{ current: edit.previous, replacement: value }] })
  const key = await operationKey('harness-revision', [sessionId, body])
  if (new TextEncoder().encode(JSON.stringify(body)).length > 8192) {
    throw new Error('修订内容超过服务可接受的大小，请缩短。')
  }
  signal.throwIfAborted()
  const result = await cpaWorkbenchApi.revise(body, key)
  const next = result.run
  if (!next || !matchesSession(next, sessionId, run.run_id) || !next.task_contract ||
      next.current_contract_revision !== run.current_contract_revision + 1 ||
      next.task_contract.revision !== next.current_contract_revision ||
      (edit.kind === 'goal' ? next.task_contract.goal !== value
        : !next.task_contract.constraints.includes(value)) ||
      (edit.kind === 'replaceConstraint' && next.task_contract.constraints.includes(edit.previous))) {
    throw new Error('服务未确认当前任务的确切修订版本。')
  }
}

export async function answerExecution(
  sessionId: string, shown: AgentRunControlSnapshot, row: RunInteraction,
  answer: Record<string, unknown>, signal: AbortSignal,
) {
  const run = await requireSameRun(sessionId, shown)
  signal.throwIfAborted()
  if (!waiting.has(run.status) || run.cancel_requested || run.pause_requested ||
      !interactionMatches(row, run, sessionId)) {
    throw new Error('原问题或计划版本已更新，未提交回答。')
  }
  const body: InteractionAnswer = {
    request_id: row.request_id, contract_revision: row.contract_revision,
    plan_version: row.plan_version, answer,
  }
  // Same exact request and explicit decision retry with the same key across
  // refresh. Don't persist personal answers or retry writes from observers.
  const key = await operationKey('harness-answer', body)
  signal.throwIfAborted()
  const result = await cpaWorkbenchApi.answerInteraction(run.run_id, body, key)
  if (result.receipt?.request_id !== row.request_id || result.receipt?.status !== 'answered') {
    throw new Error('尚不能确认回答回执。')
  }
}
