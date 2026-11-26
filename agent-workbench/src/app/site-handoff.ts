import { isCareerResourceUri, isPipelineTaskId, type AgentResourceReference } from '../../../src/composables/agentResourceHandoffContract'

export const candidateMode = 'harness-acceptance'
export const workbenchRoute = '/app/student/ai-assistant'
export const workbenchDocument = '/harness-workbench/'
const selectionKind = 'cpa:harness-session:v1'
const referenceKind = 'cpa:harness-reference:v1'
const sessionPattern = /^session_[A-Za-z\d_-]{1,96}$/

export function validSessionId(value: unknown): value is string {
  return typeof value === 'string' && sessionPattern.test(value)
}

/** A login return can only target the one protected workbench route. */
export function workbenchLoginReturn(value: unknown) {
  if (typeof value !== 'string' || !value.startsWith('/') || value.length > 4096) return undefined
  try {
    const origin = 'https://workbench.invalid'
    const url = new URL(value, origin)
    if (url.origin !== origin || url.pathname !== workbenchRoute) return undefined
    return url.pathname + url.search + url.hash
  } catch {
    return undefined
  }
}

export function workbenchSelection(data: unknown) {
  if (!data || typeof data !== 'object' || !('kind' in data) || data.kind !== selectionKind ||
      !('sessionId' in data) || !validSessionId(data.sessionId)) return undefined
  return data.sessionId
}

export type WorkbenchReference = AgentResourceReference

/** Empty means no incoming reference; null means malformed/ambiguous. */
export function readWorkbenchReference(task: unknown, uri: unknown): WorkbenchReference | undefined | null {
  if (task === undefined && uri === undefined) return undefined
  if (uri === undefined && isPipelineTaskId(task) && task.length <= 128) return { kind: 'pipeline_task', taskId: task }
  if (task === undefined && isCareerResourceUri(uri)) return { kind: 'career_resource', uri }
  return null
}

export function workbenchReferenceQuery(value: WorkbenchReference) {
  return value.kind === 'pipeline_task' ? { task_id: value.taskId } : { resource_uri: value.uri }
}

function referenceId(value: WorkbenchReference) {
  return value.kind === 'pipeline_task' ? value.taskId : value.uri
}

export function referenceWasHandled(data: unknown, current: WorkbenchReference, session: unknown) {
  return data !== null && typeof data === 'object' && 'kind' in data && data.kind === referenceKind &&
    'sessionId' in data && validSessionId(data.sessionId) && (session === undefined || data.sessionId === session) &&
    'referenceId' in data && data.referenceId === referenceId(current) ? data.sessionId : undefined
}

export function reflectReferenceHandled(sessionId: string, reference: WorkbenchReference) {
  if (window.parent !== window) {
    window.parent.postMessage({ kind: referenceKind, sessionId, referenceId: referenceId(reference) }, location.origin)
  }
  // Only remove the link hint for this document; durable state remains in CPA.
  const url = new URL(location.href)
  url.searchParams.delete('task_id')
  url.searchParams.delete('resource_uri')
  history.replaceState(history.state, '', url)
}

type CurrentSession = {
  getSnapshot(): { key?: string | null }
  subscribe(listener: () => void): () => void
}

/** Observe the real native selection, not URL guesses or localStorage writes. */
export function reflectWorkbenchSelection(source: CurrentSession, isOwned: (id: string) => boolean) {
  if (window.parent === window) return () => {}
  let sent: string | undefined
  const sync = () => {
    const id = source.getSnapshot().key
    if (!validSessionId(id) || id === sent || !isOwned(id)) return
    window.parent.postMessage({ kind: selectionKind, sessionId: id }, location.origin)
    sent = id
  }
  const off = source.subscribe(sync)
  sync()
  return off
}
