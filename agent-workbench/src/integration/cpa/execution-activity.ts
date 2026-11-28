import type { StudentExecution } from '../../../../src/api/agentTask'
import type { WorkbenchEvent } from './public-events'

export type LiveExecution = { view: StudentExecution; measuredAt: number }

// Live frames may arrive before the corresponding read. The durable boundary
// decides which frames the next read already contains; neither delivery path
// is allowed to make an activity appear twice or move it to a different Run.
export function createExecutionActivity() {
  const current = new Map<string, LiveExecution>()
  const listeners = new Map<string, Set<() => void>>()
  function publish(session: string, value?: LiveExecution) {
    if (value) current.set(session, value)
    else if (!current.delete(session)) return
    listeners.get(session)?.forEach(notify => notify())
  }
  return {
    observe(session: string, runId: string | undefined, view?: StudentExecution) {
      const prior = current.get(session)
      if (!runId || !view || view.has_reply || view.run_id !== runId) {
        if (prior?.view.run_id !== runId || view?.has_reply) publish(session)
        return
      }
      const newer = prior?.view.run_id === runId
        ? prior.view.activities.filter(item => item.sequence > view.through_seq) : []
      publish(session, { view: newer.length ? { ...view, activities: [...view.activities, ...newer] } : view,
        measuredAt: performance.now() })
    },
    ingest(session: string, event: WorkbenchEvent) {
      const prior = current.get(session)
      const activity = event.visible
      if (!prior || prior.view.run_id !== event.runId || (activity?.kind !== 'tool' && activity?.kind !== 'progress') ||
          event.runSequence <= Math.max(prior.view.through_seq, prior.view.activities.at(-1)?.sequence ?? 0)) return
      publish(session, { ...prior, view: { ...prior.view, status: event.status,
        activities: [...prior.view.activities, { ...activity, sequence: event.runSequence }] } })
    },
    current: (session: string) => current.get(session),
    watch(session: string, notify: () => void) {
      const values = listeners.get(session) ?? new Set<() => void>()
      listeners.set(session, values)
      values.add(notify)
      return () => {
        values.delete(notify)
        if (!values.size) listeners.delete(session)
      }
    },
  }
}
