/** Reconcile completed non-active turns through the existing session restore. */
import type { PiniaPluginContext } from 'pinia'
import { watch } from 'vue'

type Turn = { run_id: string; status: string }
type Timeline = { events: { event_seq: number; event_type: string }[] }
type ConversationStore = {
  sessionId: string
  activeRunId: string
  context: { turns?: Turn[] } | null
  runTimelineById: Record<string, Timeline>
  restore: () => Promise<void>
}

const terminalEvents: Record<string, string> = {
  'run.completed': 'completed', 'run.partial': 'partial',
  'run.failed': 'failed', 'run.cancelled': 'cancelled',
}

export function conversationTerminalSync({ store }: PiniaPluginContext) {
  if (store.$id !== 'agentTask') return
  const task = store as unknown as ConversationStore
  let session = ''
  let busy = false
  const attempted = new Set<string>()

  function reconcile() {
    if (session !== task.sessionId) {
      session = task.sessionId
      attempted.clear()
    }
    if (!session || !task.context || busy || typeof task.restore !== 'function') return
    for (const [runId, timeline] of Object.entries(task.runTimelineById || {})) {
      if (runId === task.activeRunId) continue
      const event = [...timeline.events].reverse().find(item => terminalEvents[item.event_type])
      if (!event) continue
      const turn = task.context.turns?.find(item => item.run_id === runId)
      // Old events outside the bounded session projection must not cause a
      // restore for every historical run when the stream reconnects.
      if (!turn || turn.status === terminalEvents[event.event_type]) continue
      const key = `${runId}:${event.event_seq}`
      if (attempted.has(key)) continue
      attempted.add(key)
      busy = true
      void task.restore().catch(() => {}).finally(() => { busy = false; reconcile() })
      return
    }
  }

  watch(() => JSON.stringify([
    task.sessionId, task.activeRunId,
    task.context?.turns?.map(turn => [turn.run_id, turn.status]),
    Object.entries(task.runTimelineById || {}).map(([id, timeline]) => [id,
      timeline.events.filter(event => terminalEvents[event.event_type]).map(event => [event.event_seq, event.event_type])]),
  ]), reconcile, { immediate: true, flush: 'post' })
}
