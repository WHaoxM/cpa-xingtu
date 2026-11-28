import type { ConversationEvent, StudentActivity, StudentExecution, StudentToolCategory } from '../../../../src/api/agentTask'
import { parseCpaRunTime } from './run-time'

export type AnswerFrame =
  | { kind: 'started' | 'completed' | 'interrupted' }
  | { kind: 'delta'; text: string }

export type WorkbenchEvent = {
  cursor: number
  runId: string
  runSequence: number
  status: string
  time: number
  visible:
    | StudentActivity
    | { kind: 'answer'; attempt: string; contractRevision?: number; frames: AnswerFrame[] }
    | { kind: 'refresh'; interactionChanged: boolean }
    | null
}

const categories: ReadonlySet<string> = new Set<StudentToolCategory>(['attachments', 'attachment', 'image', 'web', 'learning'])
const terminal: ReadonlySet<string> = new Set(['completed', 'partial', 'failed', 'cancelled'])
export const isSettledExecution = (status: string) => terminal.has(status)

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function activity(value: unknown): StudentActivity | undefined {
  const item = object(value)
  if (item?.kind === 'progress' && typeof item.text === 'string' && item.text.trim()) {
    return { kind: 'progress', text: item.text.slice(0, 160) }
  }
  if (item?.kind === 'tool' && typeof item.id === 'string' && /^[0-9a-f]{24}$/.test(item.id) &&
      typeof item.category === 'string' && categories.has(item.category) &&
      (item.state === 'started' || item.state === 'returned' || item.state === 'unavailable')) {
    return { kind: 'tool', id: item.id, category: item.category as StudentToolCategory, state: item.state }
  }
}

export function toStudentExecution(value: unknown): StudentExecution | undefined {
  const row = object(value)
  if (!row || typeof row.run_id !== 'string' || !/^run_[a-f\d]+$/.test(row.run_id) ||
      typeof row.status !== 'string' || typeof row.through_seq !== 'number' ||
      !Number.isSafeInteger(row.through_seq) || row.through_seq < 0 ||
      typeof row.has_reply !== 'boolean' || !Array.isArray(row.activities)) return
  const activities: StudentExecution['activities'] = []
  let prior = 0
  for (const value of row.activities) {
    const item = object(value)
    const sequence = item?.sequence
    const projected = activity(value)
    if (projected && typeof sequence === 'number' && Number.isSafeInteger(sequence) &&
        sequence > prior && sequence <= row.through_seq) {
      activities.push({ sequence, ...projected })
      prior = sequence
    }
  }
  return {
    run_id: row.run_id, status: row.status, through_seq: row.through_seq, has_reply: row.has_reply, activities,
    ...(typeof row.elapsed_ms === 'number' && Number.isSafeInteger(row.elapsed_ms) && row.elapsed_ms >= 0
      ? { elapsed_ms: row.elapsed_ms } : {}),
  }
}

/**
 * Only format the student API projection. In particular, never hand the
 * Harness renderer opaque event payloads, tool inputs or reasoning text.
 */
export function toWorkbenchEvent(frame: ConversationEvent): WorkbenchEvent {
  const event = frame.event
  const payload = event.payload
  let visible: WorkbenchEvent['visible'] = { kind: 'refresh', interactionChanged: false }
  if (event.event_type === 'run.agent_message') {
    visible = activity({ kind: 'progress', text: payload.message }) ?? null
  } else if (event.event_type === 'run.tool_activity') {
    const projected = activity(payload)
    visible = projected?.kind === 'tool' ? projected : null
  } else if (event.event_type === 'run.model_stream') {
    visible = null
    if (payload.schema_version === 1 && typeof payload.attempt_id === 'string' && Array.isArray(payload.frames)) {
      const frames: AnswerFrame[] = []
      for (const item of payload.frames) {
        if (!item || typeof item !== 'object') continue
        if (item.type === 'model.started') frames.push({ kind: 'started' })
        if (item.type === 'model.completed') frames.push({ kind: 'completed' })
        if (item.type === 'model.interrupted') frames.push({ kind: 'interrupted' })
        if (item.type === 'answer.delta' && item.source === 'provider.content' &&
            item.provisional === true && typeof item.text === 'string') {
          frames.push({ kind: 'delta', text: item.text })
        }
      }
      if (frames.length) visible = {
        kind: 'answer',
        attempt: payload.attempt_id,
        ...(typeof payload.contract_revision === 'number' && Number.isSafeInteger(payload.contract_revision)
          ? { contractRevision: payload.contract_revision }
          : {}),
        frames,
      }
    }
  } else if (event.event_type === 'run.interaction_requested' || event.event_type === 'run.interaction_answered') {
    visible = { kind: 'refresh', interactionChanged: true }
  }
  return {
    cursor: frame.session_seq,
    runId: frame.run_id,
    runSequence: event.event_seq,
    status: event.run_status,
    time: parseCpaRunTime(event.occurred_at),
    visible,
  }
}
