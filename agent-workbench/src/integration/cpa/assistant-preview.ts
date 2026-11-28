import type { WorkbenchEvent } from './public-events'

export type PreviewAnchor = { runId: string; contract: number; turn: number; step: number; sequence: number; runEventSeq: number }
type Attempt = {
  id: string
  runId: string
  contract: number
  text: string
  time: number
  eventSeq: number
  finished: boolean
}
type Visible = { attempt: Attempt; position: number; index: number; anchor: PreviewAnchor }
type Wire =
  | { type: 'start'; startedAfterSeq: number; turn: number; step: number }
  | { type: 'chunk'; index: number; time: number; chunk: { type: 'text-delta'; index: 0; text: string } }
  | { type: 'end'; index: number; outcome: { kind: 'abandoned' } }

const MAX_PREVIEW_CHARS = 100_000 // same upper bound as CPA's public worker bridge
const MAX_CANDIDATE_RUNS = 2
const previewStatuses = new Set(['planning', 'planned', 'running', 'steps_completed', 'finalizing'])
export const canPreviewStatus = (value: string) => previewStatuses.has(value)

/**
 * Adapt only provisional provider text to the pinned Harness stream.
 * No draft is ever written into the durable journal. The upstream fold
 * retires it before the authoritative reply or whenever its station changes.
 */
export function createAssistantPreview() {
  const candidates = new Map<string, Attempt>()
  let shown: Visible | undefined
  let authority: PreviewAnchor | undefined
  let revision = 0
  let change = 0

  const wrap = (attempt: Attempt, content: Wire) => ({
    type: 'assistant-stream' as const,
    frame: { ...content, revision: ++revision, attemptId: attempt.id },
  })

  function invalidate(runId: string) {
    if (candidates.delete(runId)) change++
  }

  function ingest(event: WorkbenchEvent) {
    const { runId, visible } = event
    if (!canPreviewStatus(event.status)) {
      invalidate(runId)
      return
    }
    const seen = candidates.get(runId)
    if (seen && Number.isSafeInteger(event.runSequence) && event.runSequence > seen.eventSeq) {
      if (authority?.runId === runId && seen.eventSeq < authority.runEventSeq &&
          event.runSequence >= authority.runEventSeq) change++
      seen.eventSeq = event.runSequence
    }
    if (visible?.kind !== 'answer' || visible.contractRevision === undefined ||
        visible.contractRevision < 1 || !/^attempt_[A-Za-z\d_-]{1,96}$/.test(visible.attempt)) return
    const id = `${runId}:${visible.contractRevision}:${visible.attempt}`
    for (const frame of visible.frames) {
      if (frame.kind === 'started') {
        if (candidates.get(runId)?.id === id) continue
        candidates.delete(runId)
        candidates.set(runId, {
          id, runId, contract: visible.contractRevision,
          text: '', time: event.time, finished: false, eventSeq: event.runSequence,
        })
        if (candidates.size > MAX_CANDIDATE_RUNS) {
          const oldestOther = [...candidates.keys()].find(key => key !== authority?.runId && key !== runId)
          if (oldestOther !== undefined) invalidate(oldestOther)
        }
        change++
        continue
      }
      const attempt = candidates.get(runId)
      if (attempt?.id !== id) continue // no rendering a suffix without an original start
      if (frame.kind === 'interrupted') {
        invalidate(runId)
      } else if (frame.kind === 'completed') {
        // Provider completion isn't a CPA publication. Keep the preview
        // temporary until history, a new attempt, or an inactive run retires it.
        attempt.finished = true
      } else if (frame.kind === 'delta' && !attempt.finished && frame.text) {
        if (attempt.text.length + frame.text.length > MAX_PREVIEW_CHARS) {
          invalidate(runId)
          continue
        }
        attempt.text += frame.text
        attempt.time = event.time
        change++
      }
    }
  }

  function anchor(value: PreviewAnchor | undefined) {
    if (authority && (!value || authority.runId !== value.runId || authority.contract !== value.contract)) {
      const old = candidates.get(authority.runId)
      if (old?.contract === authority.contract) invalidate(old.runId)
    }
    authority = value
  }

  function* flush() {
    const anchor = authority
    const candidate = anchor && candidates.get(anchor.runId)
    const valid = anchor !== undefined && candidate?.contract === anchor.contract ? candidate : undefined
    if (shown !== undefined && (!valid || shown.attempt !== valid ||
        shown.anchor.turn !== anchor?.turn || shown.anchor.sequence !== anchor?.sequence)) {
      const retired = shown
      shown = undefined
      yield wrap(retired.attempt, { type: 'end', index: retired.index, outcome: { kind: 'abandoned' } })
    }
    if (anchor === undefined || !valid || !valid.text || valid.eventSeq < anchor.runEventSeq) return
    if (shown === undefined) {
      shown = { attempt: valid, position: 0, index: 0, anchor }
      yield wrap(valid, { type: 'start', startedAfterSeq: anchor.sequence, turn: anchor.turn, step: anchor.step })
    }
    const tail = valid.text.slice(shown.position)
    if (!tail) return
    shown.position += tail.length
    yield wrap(valid, {
      type: 'chunk', index: shown.index++, time: Number.isFinite(valid.time) ? valid.time : Date.now(),
      chunk: { type: 'text-delta', index: 0, text: tail },
    })
  }

  function* suspend() {
    if (!shown) return
    const retired = shown
    shown = undefined
    yield wrap(retired.attempt, { type: 'end', index: retired.index, outcome: { kind: 'abandoned' } })
  }

  return {
    ingest,
    anchor,
    flush,
    suspend,
    stamp: () => change,
    clear() {
      if (candidates.size) {
        candidates.clear()
        change++
      }
    },
  }
}
