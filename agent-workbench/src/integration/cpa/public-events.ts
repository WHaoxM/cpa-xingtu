import type { ConversationEvent } from '../../../../src/api/agentTask'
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
    | { kind: 'progress'; text: string }
    | { kind: 'answer'; attempt: string; contractRevision?: number; frames: AnswerFrame[] }
    | { kind: 'refresh'; interactionChanged: boolean }
    | null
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
    visible = typeof payload.message === 'string' && payload.message.trim()
      ? { kind: 'progress', text: payload.message.slice(0, 160) }
      : null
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
