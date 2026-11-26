import type { ConversationInputReceipt } from '../../../../src/api/agentTask'
import { ApiError } from '../../../../src/api/types'
import { reflectReferenceHandled, type WorkbenchReference } from '../../app/site-handoff'
import { cpaWorkbenchApi } from './session-api'

type Bound = { id: string; name: string; version: string }
type Attempt = { sessionId: string; revision: number; key: string }

function focusOf(task: ConversationInputReceipt['task']): Bound[] {
  const focus = task && 'focus' in task ? task.focus : undefined
  if (!Array.isArray(focus)) return []
  return focus.flatMap(row => {
    const id = row?.uri ?? row?.task_id
    return typeof id === 'string' && typeof row?.version === 'string' && typeof row?.name === 'string'
      ? [{ id, version: row.version, name: row.name }] : []
  })
}

function referenceLabel(reference: WorkbenchReference) {
  if (reference.kind === 'pipeline_task') return '这次简历核对'
  if (reference.uri.startsWith('career://me/explorations/')) return '这次方向探索'
  if (reference.uri.startsWith('career://me/action-plans/')) return '这份行动计划'
  if (reference.uri.startsWith('career://me/reports/')) return '这份岗位报告'
  if (reference.uri === 'career://me/resume') return '你的已确认简历'
  if (reference.uri === 'career://me/portrait') return '你的当前画像'
  return '这份业务资料'
}

export function createResourceHandoff(
  reference: WorkbenchReference | undefined,
  target: string | undefined,
  verifyOwner: () => Promise<void>,
  refresh: (sessionId: string) => void,
) {
  let draft = reference
  let prepared: Attempt | undefined
  let busy = false
  let error = ''
  const latest = new Map<string, Bound[]>()
  const listeners = new Set<() => void>()
  const signal = () => listeners.forEach(wake => wake())
  const belongs = (sessionId: string) => !!draft && (!target || target === sessionId)
  const errorNotice = (message: string) => { error = message; signal() }

  function observe(sessionId: string, snapshot: ConversationInputReceipt) {
    const focus = focusOf(snapshot.task)
    if (JSON.stringify(latest.get(sessionId) ?? []) === JSON.stringify(focus)) return
    if (focus.length) latest.set(sessionId, focus)
    else latest.delete(sessionId)
    signal()
  }

  function handled(sessionId: string, current: WorkbenchReference) {
    draft = undefined
    prepared = undefined
    error = ''
    reflectReferenceHandled(sessionId, current)
    signal()
  }

  return {
    observe,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    view(sessionId: string) {
      const pending = draft && belongs(sessionId) ? referenceLabel(draft) : undefined
      return {
        pending,
        names: latest.get(sessionId)?.map(item => item.name) ?? [],
        busy: !!pending && busy, error: pending && error ? error : '',
      }
    },
    assertPromptAllowed(sessionId: string) {
      if (belongs(sessionId)) {
        throw new Error('请先确认带入上方的业务资料，或选择不带入；未发送消息。')
      }
    },
    dismiss(sessionId: string) {
      if (!draft || busy || !belongs(sessionId)) return
      handled(sessionId, draft)
    },
    async attach(sessionId: string, stillSelected: () => boolean) {
      if (!draft || busy || !belongs(sessionId) || !stillSelected()) return
      const current = draft
      // The first explicit confirmation ties this hint to one Session.
      // Never move the reference if the user changes tabs mid-request.
      target = sessionId
      busy = true
      error = ''
      signal()
      try {
        await verifyOwner()
        const before = await cpaWorkbenchApi.readInputs(sessionId)
        await verifyOwner()
        if (!stillSelected()) return
        observe(sessionId, before)
        const ref = current.kind === 'pipeline_task' ? { task_id: current.taskId } : { uri: current.uri }
        const id = current.kind === 'pipeline_task' ? current.taskId : current.uri
        if (focusOf(before.task).some(item => item.id === id)) {
          handled(sessionId, current) // owner readback already proves the current binding
          return
        }
        if (before.task?.active_run_id || before.task?.inbox?.length) {
          errorNotice('当前会话还有运行或排队任务。请先等待结束，不会替换它们的资料。')
          return
        }
        const revision = before.task?.revision
        if (!Number.isSafeInteger(revision)) throw new Error('missing task revision')
        if (prepared && prepared.revision !== revision) {
          prepared = undefined
          errorNotice('会话资料已变化，请核对后再明确关联，不会覆盖其他操作。')
          return
        }
        prepared ??= { sessionId, revision, key: `harness-link-${crypto.randomUUID()}` }
        const applied = await cpaWorkbenchApi.bindBusinessReference(prepared.sessionId, ref, prepared.revision, prepared.key)
        const saved = focusOf(applied).find(item => item.id === id)
        if (!saved) throw new Error('missing handoff proof')
        const confirmed = await cpaWorkbenchApi.readInputs(sessionId)
        await verifyOwner()
        observe(sessionId, confirmed)
        if (!stillSelected()) return
        if (!focusOf(confirmed.task).some(item => item.id === saved.id && item.version === saved.version)) {
          prepared = undefined
          errorNotice('已无法核对关联的资料版本。请重新打开业务资料确认，不会自动发送。')
          return
        }
        handled(sessionId, current)
        refresh(sessionId)
      } catch (cause) {
        if (cause instanceof ApiError && [400, 403, 404, 409].includes(cause.status)) {
          prepared = undefined
          errorNotice(cause.status === 409 ? '会话状态已更新；请重新核对后再关联。'
            : '此资料不可关联到当前账号的会话。')
        } else {
          errorNotice('未能确认关联。可再次点击重新读取；不会自动重试或发送消息。')
        }
      } finally {
        busy = false
        signal()
      }
    },
  }
}
