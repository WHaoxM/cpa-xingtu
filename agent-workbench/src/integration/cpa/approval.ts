import type { RunInteraction } from '../../../../src/api/agentTask'
import { answerExecution, readExecution } from './execution'

type OpenApproval = { sessionId: string; requestId: string; label: string; prompt: string }
type Published = { eventId: string; approval: OpenApproval; responding?: true }
type Frame =
  | { type: 'cancel'; eventId: string }
  | { type: 'waterfall'; event: 'approval/request'; eventId: string; agentId: string;
      request: { toolName: string; callId: string; reason: string } }

/** Browser-bound carriers for the original scoped approval events; CPA owns durable consent. */
export function createApprovalWaterfalls(invalidate: () => void) {
  const pending = new Map<string, OpenApproval>()
  const generations = new Map<string, Map<string, Published>>()
  let revision = 0

  function observe(sessionId: string, row: RunInteraction | null) {
    const prior = pending.get(sessionId)
    const next = row?.kind === 'resume_confirmation' && /^interaction_[a-f0-9]{32}$/.test(row.request_id) &&
      row.request.label && row.request.prompt
      ? { sessionId, requestId: row.request_id, label: row.request.label, prompt: row.request.prompt } : undefined
    if (next?.requestId === prior?.requestId) return
    if (next) pending.set(sessionId, next)
    else pending.delete(sessionId)
    revision += 1
    invalidate()
  }

  function* frames(clientId: string): Generator<Frame> {
    const sent = generations.get(clientId)
    if (!sent) return
    for (const [sessionId, published] of sent) {
      if (published.approval === pending.get(sessionId)) continue
      sent.delete(sessionId)
      yield { type: 'cancel', eventId: published.eventId }
    }
    for (const [sessionId, approval] of pending) {
      if (sent.has(sessionId)) continue
      const eventId = crypto.randomUUID()
      sent.set(sessionId, { eventId, approval })
      yield {
        type: 'waterfall', event: 'approval/request', eventId, agentId: sessionId,
        request: { toolName: approval.label, callId: approval.requestId, reason: approval.prompt },
      }
    }
  }

  async function respond(args: Record<string, unknown>, signal: AbortSignal, refresh: (sessionId: string) => void) {
    const sent = typeof args.clientId === 'string' ? generations.get(args.clientId) : undefined
    const published = sent && [...sent.values()].find(row => row.eventId === args.eventId)
    if (!published || published.responding || pending.get(published.approval.sessionId) !== published.approval) {
      return // Posted after cancellation or from an old Connection generation.
    }
    const outcome = args.outcome as { kind?: unknown; value?: unknown } | null
    if (outcome?.kind === 'next' || outcome?.kind === 'rejected') return // UI delegated; not a student decision.
    if (outcome?.kind !== 'result' || (outcome.value !== 'allowed-once' && outcome.value !== 'rejected')) {
      throw new Error('没有收到本次确认的明确选择。')
    }
    published.responding = true
    const { sessionId, requestId } = published.approval
    try {
      const { pending: row, run } = await readExecution(sessionId, signal)
      if (!run || row?.kind !== 'resume_confirmation' || row.request_id !== requestId) {
        throw new Error('这项确认已经更新。')
      }
      await answerExecution(sessionId, run, row, { decision: outcome.value }, signal)
    } finally {
      refresh(sessionId)
    }
  }

  return {
    observe, frames, respond, revision: () => revision,
    open: (clientId: string) => { generations.set(clientId, new Map()) },
    close: (clientId: string) => { generations.delete(clientId) },
  }
}
