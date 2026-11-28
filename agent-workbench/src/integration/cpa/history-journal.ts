import { cpaWorkbenchApi, followWorkbenchSession, WorkbenchEventGap } from './session-api'
import { canPreviewStatus, createAssistantPreview, type PreviewAnchor } from './assistant-preview'
import { parseCpaRunTime } from './run-time'
import { appendActivity, closeActivity, parseExecution, record, type NativeTodo } from './native-activity'
import type { ConversationInputBody, ConversationInputReceipt } from '../../../../src/api/agentTask'
import { ApiError } from '../../../../src/api/types'

type History = Awaited<ReturnType<typeof cpaWorkbenchApi.readHistory>>
type Message = History['messages'][number]
type HistoryPart =
  | { type: 'text'; text: string }
  | { type: 'file'; attachment: { attachmentId: string; name: string; bytes: number } }
const RUN_USER_ID = /^task-user-(run_[a-f\d]+)$/
const RUN_REPLY_ID = /^task-reply-(run_[a-f\d]+)(?:-\d+)?$/
const RUN_CONTROL_ID = /^task-control-(run_[a-f\d]+)-(\d{1,16})$/
const CONTROL_PREFIX = '结构化任务变更（不是用户原话）：'
const RECENT_MESSAGES = 40
const MAX_MESSAGES_PER_WINDOW = 100
const last = <T>(items: readonly T[]): T | undefined => items[items.length - 1]

function timeOf(message?: Message) {
  if (!message?.timestamp) return 0
  const isRunMessage = RUN_USER_ID.test(message.messageId) ||
    RUN_REPLY_ID.test(message.messageId) || RUN_CONTROL_ID.test(message.messageId)
  const time = isRunMessage ? parseCpaRunTime(message.timestamp) : Date.parse(message.timestamp)
  return Number.isFinite(time) ? time : 0
}

function displayEnd(message: Message, runId?: string): object {
  const projection = message.execution as { run_id?: unknown; status?: unknown; elapsed_ms?: unknown } | undefined
  if (runId && projection?.run_id === runId) {
    const actual = projection.elapsed_ms
    const duration = typeof actual === 'number' && Number.isSafeInteger(actual) && actual >= 0
      ? { cpaElapsedMs: actual } : {}
    switch (projection.status) {
      case 'completed': return { kind: 'completed', cpaRecorded: true, ...duration }
      case 'partial': return { kind: 'error', error: { message: '此回复仅部分完成，请查看已保存内容。' },
        cpaRecorded: true, cpaPartial: true, ...duration }
      case 'failed': return { kind: 'error', error: { message: '此轮任务未完成。' }, cpaRecorded: true, ...duration }
      case 'needs_reconciliation': return { kind: 'error', error: { message: '此轮任务暂未完成。' }, cpaRecorded: true }
      // A settled cancellation uses Harness's Stop presentation, not its
      // interrupted-process crash message.
      case 'cancelled': return { kind: 'aborted', reason: { kind: 'user' }, cpaRecorded: true, ...duration }
    }
  }
  switch (message.outcome?.status) {
    case 'completed': return { kind: 'completed', cpaRecorded: true }
    case 'partial': return { kind: 'error', error: { message: '此回复仅部分完成，请查看已保存内容。' }, cpaRecorded: true, cpaPartial: true }
    case 'failed': return { kind: 'error', error: { message: '此轮任务未完成。' }, cpaRecorded: true }
    default: return { kind: 'cpa/recorded-message' }
  }
}

function persistedControlText(message: Message, identity: RegExpExecArray) {
  const generic = '任务设置变更（不是对话消息）'
  if (!message.content.startsWith(CONTROL_PREFIX)) return generic
  try {
    const accepted = JSON.parse(message.content.slice(CONTROL_PREFIX.length))
    if (accepted?.task_id !== identity[1] || !Number.isSafeInteger(accepted.expected_revision) ||
        accepted.expected_revision + 1 !== Number(identity[2])) return generic
    const patch = accepted.patch
    // Permit the user-authored text from known fields only, not the stored
    // control JSON, service IDs, or internal planning/budget fields.
    if (accepted.intent === 'revise_goal' && typeof patch?.goal === 'string') {
      return `${generic}\n新目标：${patch.goal}`
    }
    if (accepted.intent === 'supplement') {
      const additions: string[] = Array.isArray(patch?.add_constraints)
        ? patch.add_constraints.filter((line: unknown): line is string => typeof line === 'string') : []
      const changes: string[] = Array.isArray(patch?.constraint_updates)
        ? patch.constraint_updates.flatMap((row: { replacement?: unknown } | null) =>
          typeof row?.replacement === 'string' ? [row.replacement] : []) : []
      const notes = [
        ...additions.map(line => `新增约束：${line}`),
        ...changes.map(line => `修改约束：${line}`),
      ]
      if (notes.length) return [generic, ...notes].join('\n')
    }
  } catch {
    // Fail closed: don't expose raw JSON if older records don't match.
  }
  return generic
}

/**
 * Project the CPA display timeline, not the upstream execution log. Each
 * canonical message contributes its base entries plus verified public
 * activity. Prefix counts come from the same projection on the server and
 * give the original journal contiguous sequences through older pages.
 */
function makeRecords(page: History, requestForRun: (runId: string) => string | undefined) {
  let seq = page.window.start * 3 + page.window.preceding_assistants * 2 + (page.window.preceding_activity_rows ?? 0)
  return page.messages.map((message, index) => {
    const turn = page.window.start + index + 1
    const time = timeOf(message)
    const change = message.role === 'user' ? RUN_CONTROL_ID.exec(message.messageId) : null
    const runId = (message.role === 'user' ? RUN_USER_ID : RUN_REPLY_ID).exec(message.messageId)?.[1]
    const execution = page.window.preceding_activity_rows !== undefined ? parseExecution(message.execution, runId) : undefined
    const ownsActivity = execution && (message.role === 'assistant' || !execution.hasReply)
    // A reply group is a read-only layout record. Only an active, measured
    // task may start the original native live clock.
    const rows = [record(seq++, execution?.start ?? time, 'turn/start', {
      turn, ...(message.role === 'user' ? { cpaRunClock: ownsActivity ? execution.start ?? null : null } : {}),
    })]
    const parts: HistoryPart[] = [{ type: 'text', text: change ? persistedControlText(message, change) : message.content }]
    if (message.inputAttachments) {
      for (const file of message.inputAttachments) {
        if (file.available && file.file_id && file.name && Number.isSafeInteger(file.bytes) && file.bytes >= 0) {
          parts.push({ type: 'file', attachment: { attachmentId: file.file_id, name: file.name, bytes: file.bytes } })
        } else {
          parts.push({ type: 'text', text: '\n原附件不可核对' })
        }
      }
    } else {
      for (const title of message.legacyAttachmentNames) parts.push({ type: 'text', text: '\n附件：' + title })
    }
    const content = { id: message.messageId, role: message.role, content: parts }
    let step = 1
    if (message.role === 'user') {
      const rpcId = runId && requestForRun(runId)
      rows.push(record(seq++, time, 'user/message', {
        ...content, source: { kind: 'user', ...(rpcId ? { rpcId } : {}) },
      }, true))
      rows.push(runId || change ? record(seq++, time, 'step/start', { turn, step: 1 })
        : record(seq++, time, 'turn/end', { turn, reason: displayEnd(message) }))
      if (ownsActivity) {
        step = appendActivity(execution, rows, turn, message.messageId)
        seq = last(rows)!.event.seq + 1
        if (closeActivity(execution.status)) {
          const end = execution.end ?? time
          rows.push(record(seq++, end, 'step/end', { turn, step }))
          rows.push(record(seq++, end, 'turn/end', { turn, reason: displayEnd(message, runId) }))
        }
      }
    } else {
      rows.push(record(seq++, time, 'step/start', { turn, step: 1 }))
      if (ownsActivity) {
        step = appendActivity(execution, rows, turn, message.messageId)
        seq = last(rows)!.event.seq + 1
      }
      rows.push(record(seq++, time, 'assistant/message', {
        turn, step, message: { ...content, source: { provider: '', model: '' } }, stream: [],
      }, true))
      if (execution?.deliverables.length && execution.status === 'completed') {
        rows.push(record(seq++, execution.end ?? time, 'deliverables/presented', {
          turn, callId: `${message.messageId}-presentation`, files: execution.deliverables,
        }))
      }
      rows.push(record(seq++, execution?.end ?? time, 'step/end', { turn, step }))
      rows.push(record(seq++, execution?.end ?? time, 'turn/end', { turn, reason: displayEnd(message, runId) }))
    }
    let todos: NativeTodo[] | null = null
    if (ownsActivity) for (const activity of execution.activities) {
      if (activity.kind === 'todos') todos = activity.todos
    }
    return { ordinal: turn - 1, id: message.messageId, step, rows, todos }
  })
}

type Group = ReturnType<typeof makeRecords>[number]

function previewAnchor(snapshot: ConversationInputReceipt, tail: Group | undefined): PreviewAnchor | undefined {
  const run = snapshot.run
  const entry = tail && last(tail.rows)
  const change = tail && RUN_CONTROL_ID.exec(tail.id)
  if (!run || run.run_id !== snapshot.task?.active_run_id || run.cancel_requested || run.pause_requested ||
      !run.current_contract_revision || !Number.isSafeInteger(run.current_contract_revision) ||
      !canPreviewStatus(run.status) || !tail || !entry) return
  if (change ? change[1] !== run.run_id || Number(change[2]) !== run.current_contract_revision
    : RUN_USER_ID.exec(tail.id)?.[1] !== run.run_id) return
  const seq = 'last_event_seq' in run ? run.last_event_seq : undefined
  if (typeof seq !== 'number' || !Number.isSafeInteger(seq) || seq < 0) return
  return { runId: run.run_id, contract: run.current_contract_revision, turn: tail.ordinal + 1, step: tail.step,
    sequence: entry.event.seq, runEventSeq: seq }
}
type ComposerBinding = { ids: string[]; revision: number }
type Pending = {
  key: string
  echoKey: string
  mode: string
  input: ConversationInputBody
  binding?: ComposerBinding
  prepared?: Promise<ConversationInputBody>
  inputId?: string
  runId?: string
}

function boundedCount(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
    ? Math.min(MAX_MESSAGES_PER_WINDOW, value)
    : RECENT_MESSAGES
}

function sleep(signal: AbortSignal, ms: number) {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>(resolve => {
    const stop = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      resolve()
    }
    const timer = setTimeout(stop, ms)
    signal.addEventListener('abort', stop, { once: true })
  })
}

// The pinned Gateway recognizes this marker on Errors crossing a separately
// bundled Connection. Its native RemoteJournalStream then opens a fresh
// snapshot generation, retaining the last displayed window until replacement.
class JournalGenerationLost extends Error {
  readonly dshRemoteStreamFailure = { kind: 'carrier' } as const
}

function temporarilyUnavailable(error: unknown) {
  return error instanceof ApiError &&
    (error.kind === 'network' || [408, 429, 500, 502, 503, 504].includes(error.status))
}

function eventCursorLost(error: unknown) {
  return error instanceof WorkbenchEventGap || (error instanceof ApiError && error.status === 409 &&
    !!error.body && typeof error.body === 'object' && 'code' in error.body &&
    error.body.code === 'AGENT_RUN_CONFLICT')
}

export function createHistoryJournal(
  observe: (
    sessionId: string, value: ConversationInputReceipt,
    rpcIdFor: (inputId: string) => string | undefined, throughSeq?: number,
  ) => void,
  catalogTitle: (sessionId: string) => string | undefined,
  projectInteractions: (sessionId: string, snapshot: ConversationInputReceipt, throughSeq: number, signal: AbortSignal) => Promise<void>,
  projectTodos: (sessionId: string, revision: number, todos: NativeTodo[] | null, throughSeq: number) => void,
) {
  const submitted = new Map<string, Map<string, Pending>>()
  const unconfirmed = new Map<string, Pending>()
  const sending = new Set<string>()
  const listeners = new Map<string, Set<() => void>>()
  const refreshGeneration = new Map<string, number>()

  function wake(sessionId: string, readBack = true) {
    if (readBack) refreshGeneration.set(sessionId, (refreshGeneration.get(sessionId) ?? 0) + 1)
    listeners.get(sessionId)?.forEach(listener => listener())
  }

  function waitForUpdates(sessionId: string, signal: AbortSignal, ms: number) {
    if (signal.aborted) return Promise.resolve()
    const waiting = listeners.get(sessionId) ?? new Set<() => void>()
    listeners.set(sessionId, waiting)
    return new Promise<void>(resolve => {
      const done = () => {
        clearTimeout(timer)
        waiting.delete(done)
        if (!waiting.size) listeners.delete(sessionId)
        signal.removeEventListener('abort', done)
        resolve()
      }
      const timer = setTimeout(done, ms)
      waiting.add(done)
      signal.addEventListener('abort', done, { once: true })
      if (signal.aborted) done()
    })
  }

  function admitted(sessionId: string, runId: string) {
    return [...(submitted.get(sessionId)?.values() ?? [])].find(item => item.runId === runId)?.echoKey
  }

  function publishSnapshot(sessionId: string, snapshot: ConversationInputReceipt, throughSeq?: number) {
    const receipts = new Map(
      [...(submitted.get(sessionId)?.values() ?? [])].flatMap(row => row.inputId ? [[row.inputId, row.echoKey] as const] : []),
    )
    observe(sessionId, snapshot, id => receipts.get(id), throughSeq)
  }

  async function reconcileReceipts(sessionId: string, page: History, signal: AbortSignal) {
    const entries = submitted.get(sessionId)
    if (!entries?.size || !page.messages.some(message => RUN_USER_ID.test(message.messageId))) return
    // Receipt lookup is owner-scoped and read-only; observing or reconnecting
    // must never send the input again, even if it waited in the inbox.
    for (const item of entries.values()) {
      if (item.runId) continue
      signal.throwIfAborted()
      // The run's history row can arrive over SSE before the POST response.
      // In that ordering read the same operation, not a match on message text.
      // Project rpcId with the first durable row so Harness can retire its echo.
      const receipt = item.inputId
        ? await cpaWorkbenchApi.readInputReceipt(sessionId, item.inputId, signal)
        : (await cpaWorkbenchApi.readOperationReceipt(sessionId, item.key, signal))?.receipt
      signal.throwIfAborted()
      if (!receipt) continue
      item.inputId = receipt.input_id
      if (receipt.run_id) item.runId = receipt.run_id
    }
  }

  async function submit(sessionId: string, key: string, message: string, fileIds: string[], mode: string, signal?: AbortSignal) {
    if (sending.has(sessionId)) throw new Error('本会话正在确认上一次发送，请稍等。')
    sending.add(sessionId)
    try {
      await submitOnce(sessionId, key, message, fileIds, mode, signal)
    } finally {
      sending.delete(sessionId)
    }
  }

  function confirmSubmission(sessionId: string, pending: Pending, state: ConversationInputReceipt) {
    const receipt = state.receipt
    if (!receipt?.input_id) throw new Error('服务未确认输入是否被接收。')
    pending.inputId = receipt.input_id
    pending.runId ??= receipt.run_id
    unconfirmed.delete(sessionId)
    publishSnapshot(sessionId, state)
    wake(sessionId)
  }

  function avoidLateEcho(state: ConversationInputReceipt) {
    if (state.receipt?.status === 'queued' &&
        state.task.inbox?.some(item => item.input_id === state.receipt?.input_id)) return
    // A recovered input can already be in durable history (or have been
    // removed). Don't publish a second optimistic echo for a row the native
    // client is no longer guaranteed to observe as a new event.
    throw new Error(state.receipt?.status === 'removed'
      ? '已核对原消息曾被接收，之后已从队列移除。本次没有新增消息。'
      : '已核对原消息被接收，本次没有新增消息。请查看会话记录，勿重复发送。')
  }

  async function submitOnce(sessionId: string, key: string, message: string, fileIds: string[], mode: string, signal?: AbortSignal) {
    const requests = submitted.get(sessionId) ?? new Map<string, Pending>()
    submitted.set(sessionId, requests)
    const matches = (item: Pending) => item.input.message === message &&
      JSON.stringify(item.input.attachment_ids) === JSON.stringify(fileIds) &&
      item.mode === mode
    signal?.throwIfAborted()
    const unresolved = unconfirmed.get(sessionId)
    if (unresolved) {
      const received = await cpaWorkbenchApi.readOperationReceipt(sessionId, unresolved.key)
      if (received) {
        if (matches(unresolved)) unresolved.echoKey = key
        confirmSubmission(sessionId, unresolved, received)
        if (matches(unresolved)) {
          avoidLateEcho(received)
          return
        }
        throw new Error('已核对上次消息被接收，本次新内容没有发送。请确认后再次发送。')
      }
      if (!matches(unresolved)) {
        throw new Error('上次发送还未确认。请保留原文字和附件再次发送以核对，或刷新查看会话。')
      }
    }
    const existing = unresolved ?? requests.get(key)
    if (existing && !matches(existing)) {
      throw new Error('同一发送操作不能替换内容。')
    }
    if (existing?.inputId) return
    signal?.throwIfAborted()
    const snapshot = existing ? undefined : await cpaWorkbenchApi.readInputs(sessionId)
    if (!existing && !Number.isSafeInteger(snapshot?.task?.revision)) throw new Error('未能确认会话版本，未发送。')
    if (!existing && mode === 'steer' && snapshot?.task?.active_run_id) {
      throw new Error('星途当前运行不支持立即改向；请选择排队或先停止任务。')
    }
    const input = existing?.input ?? {
      message, attachment_ids: fileIds, expected_revision: snapshot!.task.revision,
      settings: { conversation_profile: 'unified-v1' as const, plan_mode: false },
    }
    let binding: ComposerBinding | undefined
    if (!existing && fileIds.length) {
      const composerIds = (snapshot?.task?.composer_files ?? []).map(file => file.file_id)
      const ids = [...new Set([...composerIds, ...fileIds])]
      if (ids.length > 8) throw new Error('待发送附件超过 8 份；请先清理原有草稿或减少所选附件。')
      if (ids.length !== composerIds.length) binding = { ids, revision: input.expected_revision }
    }
    const pending: Pending = existing ?? { key, echoKey: key, mode, input, binding }
    pending.echoKey = key
    requests.set(pending.key, pending)
    signal?.throwIfAborted()
    // Save the composer selection once, then freeze the input body. The owner
    // may already have a separate draft: those files stay selected there, but
    // only the attachment IDs from this prompt are sent.
    pending.prepared ??= prepareInput(sessionId, pending).catch(error => {
      pending.prepared = undefined
      throw error
    })
    const prepared = await pending.prepared
    signal?.throwIfAborted()
    let state: ConversationInputReceipt
    let recovered = false
    try {
      state = await cpaWorkbenchApi.submit(sessionId, prepared, pending.key)
      if (!state.receipt?.input_id) throw new Error('接收响应没有输入身份。')
    } catch (error) {
      if (error instanceof ApiError && [400, 401, 403, 409].includes(error.status)) {
        // On a first attempt the server definitively refused this body. If
        // an earlier response was lost, check the same key even on conflict.
        if (!unresolved) {
          requests.delete(pending.key)
          throw error
        }
        const previouslyReceived = await cpaWorkbenchApi.readOperationReceipt(sessionId, pending.key)
        if (!previouslyReceived) {
          if (error.status === 400 || error.status === 409) {
            unconfirmed.delete(sessionId)
            requests.delete(pending.key)
          }
          throw error
        }
        state = previouslyReceived
        recovered = true
      } else {
        unconfirmed.set(sessionId, pending)
        const received = await cpaWorkbenchApi.readOperationReceipt(sessionId, pending.key).catch(() => null)
        if (!received) {
          wake(sessionId)
          throw new Error('未能确认发送结果。再次发送相同文字和附件会核对同一次操作，不会另开一次。')
        }
        state = received
        recovered = true
      }
    }
    confirmSubmission(sessionId, pending, state)
    if (recovered) avoidLateEcho(state)
  }

  async function prepareInput(sessionId: string, pending: Pending): Promise<ConversationInputBody> {
    const binding = pending.binding
    if (!binding) return pending.input
    const context = await cpaWorkbenchApi.bindComposer(
      sessionId, binding.ids, binding.revision, `harness-attachments-${pending.key}`,
    )
    const files = new Set(context.composer_files?.map(file => file.file_id))
    if (context.revision !== binding.revision + 1 || files.size !== binding.ids.length ||
        !binding.ids.every(id => files.has(id))) {
      throw new Error('待发送附件已在另一处变化，未发送。请重新打开会话核对。')
    }
    return { ...pending.input, expected_revision: context.revision }
  }

  async function page(sessionId: string, request: { throughSeq?: unknown; beforeSeq?: unknown; maxMessages?: unknown }, signal: AbortSignal) {
    const maxMessages = boundedCount(request.maxMessages)
    const cutoff = Math.min(
      typeof request.throughSeq === 'number' ? request.throughSeq : Number.MAX_SAFE_INTEGER,
      typeof request.beforeSeq === 'number' ? request.beforeSeq - 1 : Number.MAX_SAFE_INTEGER,
    )
    let window = await cpaWorkbenchApi.readHistory(sessionId, undefined, signal)
    let groups: Group[] = []
    while (true) {
      signal.throwIfAborted()
      const current = makeRecords(window, runId => admitted(sessionId, runId))
        .filter(group => (group.rows[0]?.event.seq ?? Number.MAX_SAFE_INTEGER) <= cutoff)
      groups = [...current, ...groups]
      if (window.window.start === 0 || groups.length >= maxMessages || !window.window.before_message_id) break
      const previous = await cpaWorkbenchApi.readHistory(sessionId, window.window, signal)
      if (previous.window.end !== window.window.start || !previous.messages.length) {
        throw new Error('读取较早消息时，历史窗口已变化。请重新打开会话。')
      }
      window = previous
    }
    const selected = groups.slice(-maxMessages)
    return {
      records: selected.flatMap(group => group.rows.filter(row => row.event.seq <= cutoff)),
      hasMore: (selected[0]?.ordinal ?? 0) > 0,
    }
  }

  function readCurrent(sessionId: string, signal: AbortSignal) {
    signal.throwIfAborted()
    return Promise.all([
      cpaWorkbenchApi.readHistory(sessionId, undefined, signal),
      cpaWorkbenchApi.readInputs(sessionId, signal),
    ])
  }

  async function openSnapshot(sessionId: string, signal: AbortSignal) {
    // A short offline interval can outlast the Gateway's immediate transport
    // retry. The browser carrier stays installed; wait for actual owner reads
    // here before admitting the new native generation. Nothing is resubmitted.
    for (let delay = 500; ; delay = Math.min(delay * 2, 4000)) {
      const generation = refreshGeneration.get(sessionId) ?? 0
      try {
        const [history, inputs] = await readCurrent(sessionId, signal)
        await reconcileReceipts(sessionId, history, signal)
        signal.throwIfAborted()
        const groups = makeRecords(history, runId => admitted(sessionId, runId))
        const tail = last(groups)
        const watermark = (tail && last(tail.rows)?.event.seq) ?? -1
        await projectInteractions(sessionId, inputs, watermark, signal)
        signal.throwIfAborted()
        publishSnapshot(sessionId, inputs, watermark)
        projectTodos(sessionId, history.window.end, tail?.todos ?? null, watermark)
        return { history, inputs, groups, generation, tail, watermark }
      } catch (error) {
        signal.throwIfAborted()
        if (!temporarilyUnavailable(error)) throw error
        await sleep(signal, delay)
      }
    }
  }

  async function* follow(sessionId: string, request: { maxMessages?: unknown; assistantStream?: unknown }, signal: AbortSignal) {
    const opening = await openSnapshot(sessionId, signal)
    const { inputs, groups } = opening
    let currentGroups = groups
    let { history, generation, tail, watermark } = opening
    const records = groups.slice(-boundedCount(request.maxMessages))
    const userMessages = history.messages.filter(message => message.role === 'user' && !RUN_CONTROL_ID.test(message.messageId))
    const title = catalogTitle(sessionId) ??
      (history.window.start === 0 ? userMessages[0]?.content.trim().replace(/\s+/g, ' ').slice(0, 36) : undefined)
    const lastPrompt = last(userMessages)
    yield {
      type: 'snapshot',
      header: { version: 4, id: sessionId, createdAt: timeOf(history.messages[0]), isSeeded: false },
      cursor: watermark,
      records: records.flatMap(group => group.rows),
      hasMore: (records[0]?.ordinal ?? 0) > 0,
      projections: {
        asOfSeq: watermark,
        values: {
          ...(title ? { title } : {}),
          todos: tail?.todos ?? null,
          sessionListMetadata: { blank: !tail, lastPromptAt: timeOf(lastPrompt) || null },
        },
      },
      assistantStream: { revision: 0 },
    }
    let state = inputs
    const nextReadDelay = () => state.task?.active_run_id ? 1700 : 7800
    let nextRead = performance.now() + nextReadDelay()
    const preview = request.assistantStream === true ? createAssistantPreview() : undefined
    preview?.anchor(previewAnchor(state, tail))
    const feed = new AbortController()
    const cancelFeed = () => feed.abort()
    signal.addEventListener('abort', cancelFeed, { once: true })
    let cursor = 0
    let fatal: unknown
    const live = (async () => {
      while (!feed.signal.aborted) {
        try {
          await followWorkbenchSession(sessionId, {
            after: cursor, signal: feed.signal,
            apply(event) {
              cursor = event.cursor
              const before = preview?.stamp()
              preview?.ingest(event)
              if (event.visible?.kind !== 'answer') wake(sessionId)
              else if (before !== preview?.stamp()) wake(sessionId, false)
            },
          })
        } catch (error) {
          if (feed.signal.aborted) return
          preview?.clear()
          if (!temporarilyUnavailable(error)) {
            fatal = eventCursorLost(error)
              ? new JournalGenerationLost('会话事件需要新的权威快照。', { cause: error })
              : error
            wake(sessionId)
            return
          }
          // An SSE-only interruption need not replace a healthy journal.
          // Wake the owner read and reconnect the feed at its applied cursor.
          wake(sessionId)
          await sleep(feed.signal, 1600)
        }
      }
    })()
    // Reconcile only the selected session, serialized even if several feed
    // events arrive together. Timer fallback handles ordinary messages and
    // events delivered between the read and a newly waiting observer.
    try {
      while (!signal.aborted) {
        if (fatal) throw fatal
        if (generation !== (refreshGeneration.get(sessionId) ?? 0) || performance.now() >= nextRead) {
          generation = refreshGeneration.get(sessionId) ?? 0
          const [fresh, snapshot] = await readCurrent(sessionId, signal)
          signal.throwIfAborted()
          if (fatal) throw fatal
          state = snapshot
          nextRead = performance.now() + nextReadDelay()
          if (fresh.window.end !== history.window.end ||
              fresh.window.preceding_assistants !== history.window.preceding_assistants ||
              last(fresh.messages)?.messageId !== last(history.messages)?.messageId) {
            await reconcileReceipts(sessionId, fresh, signal)
            signal.throwIfAborted()
            if (fatal) throw fatal
          }
          const next = makeRecords(fresh, runId => admitted(sessionId, runId))
          const previousByOrdinal = new Map(currentGroups.map(group => [group.ordinal, group]))
          if (tail && (!next.some(group => group.ordinal === tail?.ordinal && group.id === tail?.id) ||
              next.some(group => {
                const previous = previousByOrdinal.get(group.ordinal)
                return previous !== undefined && (previous.id !== group.id || previous.rows.length > group.rows.length ||
                  previous.rows.some((row, i) => JSON.stringify(row.event) !== JSON.stringify(group.rows[i].event)))
              }))) {
            // The original journal replaces its window once (e.g. a completed
            // reply now owns its activity, or a measured start becomes known).
            throw new JournalGenerationLost('会话记录已发生结算，读取同一会话的最新快照。')
          }
          const entries = next.flatMap(group => group.rows).filter(row => row.event.seq > watermark)
          if (entries.some((entry, index) => entry.event.seq !== watermark + index + 1)) {
            throw new JournalGenerationLost('会话历史序号需要新的权威快照。')
          }
          if (entries.length && preview) yield* [...preview.suspend()]
          for (const entry of entries) {
            watermark = entry.event.seq
            yield entry
          }
          tail = last(next)
          history = fresh
          currentGroups = next
          preview?.anchor(previewAnchor(state, tail))
          publishSnapshot(sessionId, snapshot, watermark)
          projectTodos(sessionId, fresh.window.end, tail?.todos ?? null, watermark)
          await projectInteractions(sessionId, snapshot, watermark, signal)
        }
        const previewStamp = preview?.stamp()
        if (preview) yield* [...preview.flush()]
        // Don't lose notifications that arrive while the downstream consumes
        // a yielded frame or the serialized history read is in flight.
        if (fatal || preview?.stamp() !== previewStamp ||
            generation !== (refreshGeneration.get(sessionId) ?? 0)) continue
        await waitForUpdates(sessionId, signal, Math.max(0, nextRead - performance.now()))
      }
    } catch (error) {
      if (signal.aborted) return
      preview?.clear()
      if (preview) yield* [...preview.flush()]
      if (temporarilyUnavailable(error)) {
        throw new JournalGenerationLost('会话跟随暂时失联，等待权威快照。', { cause: error })
      }
      throw error
    } finally {
      signal.removeEventListener('abort', cancelFeed)
      feed.abort()
      await live
    }
  }

  return { page, follow, submit, refresh: (sessionId: string) => { wake(sessionId) } }
}
