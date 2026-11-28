import { currentAccount } from '../../../../src/api/auth'
import { createAttachmentUpload } from './attachment-upload'
import { controlsFor, readExecution } from './execution'
import { createResourceHandoff } from './resource-handoff'
import { applyQueueOperation, inboxValue, readNativeQueueEdit } from './queue'
import { createSessionProjections } from './session-projections'
import { answerNativeQuestion, questionProjection } from './questions'
import { createApprovalWaterfalls } from './approval'
import type { WorkbenchReference } from '../../app/site-handoff'
import { createHistoryJournal } from './history-journal'
import { cpaWorkbenchApi } from './session-api'
import { createSpeechRemote } from './speech'
import { deliveryPath } from './native-activity'
import type { ConversationInputReceipt } from '../../../../src/api/agentTask'
import { ApiError } from '../../../../src/api/types'

type Failure = { ok: false; error: { code: string; message: string; details: object } }
const ok = (value: unknown) => ({ ok: true as const, value })
const denied = (message = '星途工作台不支持此操作。'): Failure => ({
  ok: false,
  error: { code: 'gateway/internal', message, details: {} },
})

function untilAborted(signal: AbortSignal) {
  if (signal.aborted) return Promise.resolve()
  return new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
}

function request(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('原版工作台请求参数无效。')
  return value as Record<string, unknown>
}
// Pinned Typert remotes encode arguments by wire name, not position.
function remoteArgs(payload: unknown) {
  return request(request(payload).args)
}
function noArgs(args: Record<string, unknown>) {
  if (Object.keys(args).length !== 0) throw new Error('此工作台调用不接受额外参数。')
}
function requestArg(args: Record<string, unknown>, wire = 'request') {
  if (Object.keys(args).length !== 1 || !Object.prototype.hasOwnProperty.call(args, wire)) {
    throw new Error('原版工作台请求参数无效。')
  }
  return request(args[wire])
}
function sessionKey(value: unknown) {
  if (typeof value !== 'string' || !/^session_[A-Za-z\d_-]{1,96}$/.test(value)) {
    throw new Error('星途会话标识无效。')
  }
  return value
}
function addressKey(value: unknown) {
  const address = request(value)
  if (address.kind !== 'session') throw new Error('只能读取本人普通会话。')
  return sessionKey(address.sessionId)
}
function promptContent(value: unknown) {
  if (!Array.isArray(value)) throw new Error('原版输入缺少内容。')
  const text: string[] = []
  const files: string[] = []
  for (const valuePart of value) {
    const part = request(valuePart)
    if (part.type === 'text' && typeof part.text === 'string') text.push(part.text)
    else if (part.type === 'file' && typeof part.receiptId === 'string' && /^file_[A-Za-z\d_-]+$/.test(part.receiptId)) {
      files.push(part.receiptId)
    } else {
      throw new Error('此附件尚未通过星途上传，请从工作台的资料入口添加。')
    }
  }
  const message = text.join('')
  if (!message.trim() && !files.length) throw new Error('不能发送空消息。')
  return { message, files: [...new Set(files)] }
}

const grantFor = (id: string) => ({
  resource: { kind: 'session', id },
  actions: ['fileUploads/upload', 'session/cancel', 'session/follow', 'session/page', 'session/prompt', 'session/updateQueue',
    'userQuestions/answer', 'workspace/archiveSession', 'workspace/unarchiveSession'],
})

/**
 * A browser-local carrier for upstream Connection, never a generic RPC proxy.
 * Whitelist only calls implemented on the CPA boundary. There is no fallback
 * to an upstream Host, its cookie, a shell or an API endpoint derived from RPC
 * input. A CPA account is required on each fresh generation.
 */
export function makeCpaBridge(ownerId: string, initialSession?: string, reference?: WorkbenchReference) {
  const verifyOwner = async () => {
    if ((await currentAccount()).id !== ownerId) throw new Error('星途登录账号已改变，请刷新工作台。')
  }
  const upload = createAttachmentUpload(verifyOwner)
  const speech = createSpeechRemote(verifyOwner)
  const projections = createSessionProjections()
  const resourceHandoff = createResourceHandoff(reference, initialSession, verifyOwner, sid => { journal.refresh(sid) })
  type PublicRun = {
    running: boolean; activeId?: string; status?: string; version?: number; plan?: number; error?: string; queueRevision?: number
  }
  const observations = new Map<string, PublicRun>()
  const runListeners = new Set<() => void>()
  const approvals = createApprovalWaterfalls(() => runListeners.forEach(wake => wake()))
  const catalogTitles = new Map<string, string>()
  const journal = createHistoryJournal((session, snapshot: ConversationInputReceipt, rpcIdFor, throughSeq) => {
    projections.observe(session, 'inbox', snapshot.task.revision, inboxValue(snapshot, rpcIdFor), throughSeq)
    resourceHandoff.observe(session, snapshot)
    const before = observations.get(session)
    const activeId = snapshot.task?.active_run_id || undefined
    const status = snapshot.run?.status ?? snapshot.task?.active_run_status
    const running = !!activeId && !['completed', 'failed', 'cancelled', 'partial', 'needs_reconciliation',
      'waiting_input', 'waiting_authorization', 'paused'].includes(status ?? '')
    const previousRun = before?.activeId && snapshot.task?.turns?.find(turn => turn.run_id === before.activeId)
    const result = status ?? (previousRun ? previousRun.status : undefined)
    const error = result === 'failed' ? '星途任务未成功完成。'
      : result === 'partial' ? '星途任务仅部分完成。'
      : result === 'needs_reconciliation' ? '星途任务需要核对状态，暂勿重复发送。'
      : !activeId ? before?.error : undefined
    const version = snapshot.run?.current_contract_revision
    const plan = snapshot.run?.current_plan_version
    const queueRevision = snapshot.task?.inbox?.length || snapshot.task?.queue_paused ? snapshot.task.revision : undefined
    const next = { running, activeId, error, status, version, plan, queueRevision }
    if (before?.running === running && before.activeId === activeId && before.error === error &&
        before.status === status && before.version === version && before.plan === plan &&
        before.queueRevision === queueRevision) return
    observations.set(session, next)
    runListeners.forEach(wake => wake())
  }, session => catalogTitles.get(session), async (session, snapshot, throughSeq, signal) => {
    const waiting = ['waiting_input', 'waiting_authorization'].includes(snapshot.run?.status ?? '')
    const pending = waiting ? (await readExecution(session, signal, snapshot)).pending : null
    signal.throwIfAborted()
    projections.observe(session, 'userQuestions', snapshot.task.revision, questionProjection(pending), throughSeq)
    approvals.observe(session, pending)
  }, (session, revision, todos, throughSeq) => {
    projections.observe(session, 'todos', revision, todos, throughSeq)
  })
  if (initialSession) sessionKey(initialSession)
  const owned = new Set<string>()
  if (initialSession) owned.add(initialSession) // independently authorized by the installer
  const accessListeners = new Set<() => void>()
  const remember = (id: string) => {
    if (owned.has(id)) return
    owned.add(id)
    accessListeners.forEach(listener => listener())
  }
  async function* access(signal: AbortSignal) {
    await verifyOwner()
    signal.throwIfAborted()
    const sent = new Set(owned)
    yield {
      type: 'baseline', owner: false,
      grants: [{ resource: { kind: 'global' }, actions: ['session/create'] }, ...[...sent].map(grantFor)],
    }
    while (!signal.aborted) {
      if (owned.size === sent.size) {
        await new Promise<void>(resolve => {
          const wake = () => {
            signal.removeEventListener('abort', wake)
            accessListeners.delete(wake)
            resolve()
          }
          accessListeners.add(wake)
          signal.addEventListener('abort', wake, { once: true })
          if (signal.aborted || owned.size !== sent.size) wake()
        })
      }
      for (const id of owned) {
        if (signal.aborted) return
        if (sent.has(id)) continue
        sent.add(id)
        yield { type: 'upsert', grant: grantFor(id) }
      }
    }
  }
  async function* forwardSessionEvents(clientId: string, signal: AbortSignal) {
    const emitted = new Map<string, PublicRun>()
    while (!signal.aborted) {
      const approvalRevision = approvals.revision()
      yield* approvals.frames(clientId)
      for (const [session, value] of observations) {
        if (signal.aborted) return
        const previous = emitted.get(session)
        if (previous === value) continue
        emitted.set(session, value)
        if (!previous || previous.running !== value.running) {
          yield { type: 'emit', event: 'api-session/status', args: [session, value.running] }
        }
        if (value.error && value.error !== previous?.error) {
          yield { type: 'emit', event: 'api-session/error', args: [session, value.error] }
        }
      }
      await new Promise<void>(resolve => {
        const wake = () => {
          signal.removeEventListener('abort', wake)
          runListeners.delete(wake)
          resolve()
        }
        runListeners.add(wake)
        signal.addEventListener('abort', wake, { once: true })
        if (signal.aborted || approvalRevision !== approvals.revision() ||
            [...observations].some(([id, value]) => emitted.get(id) !== value)) wake()
      })
    }
  }
  const rpc = {
    async call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal) {
      signal?.throwIfAborted()
      if (channel !== '/api') return denied()
      const args = remoteArgs(payload)
      if (endpoint === 'speech/catalog') {
        noArgs(args)
        return ok(await speech.catalog(signal))
      }
      if (endpoint === 'speech/transcribe') {
        try {
          return ok(await speech.transcribe(requestArg(args), signal))
        } catch (error) {
          signal?.throwIfAborted()
          return { ok: false, error: { code: 'speech/transcription-failed',
            message: '这段录音暂未识别，请重录。', details: { reason: '这段录音暂未识别，请重录。' } } }
        }
      }
      if (endpoint === 'settings/describe') {
        noArgs(args)
        // No writable Host configuration, model keys or local preferences
        // document are exposed by this carrier. Upstream UI uses its defaults.
        return ok({ writable: false, hasDocument: false, namespaces: [] })
      }
      if (endpoint === 'session/list') {
        requestArg(args, '_request')
        await verifyOwner()
        const sessions = await cpaWorkbenchApi.listSessions(signal)
        await verifyOwner()
        signal?.throwIfAborted()
        const inList = !initialSession || sessions.some(session => session.session_id === initialSession)
        const visible = sessions.map(session => {
          const id = sessionKey(session.session_id)
          if (session.title) catalogTitles.set(id, session.title)
          const updatedAt = Date.parse(session.updated_at || session.created_at)
          return {
            sessionId: id,
            updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
            blank: session.blank,
            running: observations.get(id)?.running ?? false,
            agentAvailable: false,
            ...(session.title ? {
              projections: { kind: 'cached', asOfSeq: -1, values: { title: session.title } },
            } : {}),
          }
          })
        for (const session of visible) remember(session.sessionId)
        return ok({ items: inList ? visible : [
          ...visible,
          { sessionId: initialSession, updatedAt: 0, blank: false, running: false, agentAvailable: false },
        ] })
      }
      if (endpoint === 'session/create') {
        await verifyOwner()
        const options = requestArg(args)
        if (Object.keys(options).length !== 0) return denied('星途会话不使用本机目录、现有会话或额外的智能体预设。')
        signal?.throwIfAborted()
        const created = await cpaWorkbenchApi.createSession()
        await verifyOwner()
        signal?.throwIfAborted()
        if (created.student_id !== ownerId) return denied('没有找到当前账号的新会话。')
        const id = sessionKey(created.session_id)
        remember(id)
        return ok({ sessionId: id })
      }
      if (endpoint === 'workspace/initializeDefault') {
        noArgs(args)
        await verifyOwner()
        signal?.throwIfAborted()
        // CPA sessions are ungrouped and have no Host working directory.
        return ok(undefined)
      }
      if (endpoint === 'workspace/archiveSession' || endpoint === 'workspace/unarchiveSession') {
        const options = requestArg(args)
        const id = sessionKey(options.sessionId)
        const archive = endpoint === 'workspace/archiveSession'
        if (!owned.has(id) || Object.keys(options).some(key => key !== 'sessionId' && !(archive && key === 'stopActivity'))) {
          return denied()
        }
        if (options.stopActivity !== undefined && options.stopActivity !== false) {
          return denied('请先停止该会话的任务，再归档。')
        }
        await verifyOwner()
        signal?.throwIfAborted()
        try {
          const result = await cpaWorkbenchApi.setArchived(id, archive, signal)
          await verifyOwner()
          signal?.throwIfAborted()
          return ok({ archivedSessionIds: result.archivedSessionIds.map(sessionKey) })
        } catch (error) {
          signal?.throwIfAborted()
          return denied(error instanceof ApiError && error.status === 409
            ? '此会话还有未结算的输入或执行，请先完成或停止任务。'
            : '未能确认会话归档状态，请重新打开会话列表。')
        }
      }
      if (endpoint === 'session/page') {
        const options = requestArg(args)
        return ok(await journal.page(addressKey(options.address), options, signal ?? new AbortController().signal))
      }
      if (endpoint === 'skills/list') {
        const id = sessionKey(requestArg(args).sessionId)
        await verifyOwner()
        const result = await cpaWorkbenchApi.readSkills(id, signal)
        await verifyOwner()
        signal?.throwIfAborted()
        return ok(result)
      }
      if (endpoint === 'workspaceFiles/read' || endpoint === 'workspaceFiles/stat') {
        const sessionId = sessionKey(args.workspaceFileScopeId)
        const path = args.path
        if (typeof path !== 'string' || !deliveryPath.test(path)) return denied('这里只能预览已交付的文件。')
        const range = args.range === undefined ? {} : request(args.range)
        const offset = range.offset ?? 1
        const limit = range.limit ?? 400
        if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 1 ||
            typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 400 ||
            Object.keys(range).some(key => key !== 'offset' && key !== 'limit')) return denied()
        await verifyOwner()
        try {
          const source = await cpaWorkbenchApi.readDelivery(sessionId, path, signal)
          await verifyOwner()
          signal?.throwIfAborted()
          const stat = { absolutePath: path, version: source.version, bytes: source.bytes }
          if (endpoint === 'workspaceFiles/stat') return ok(stat)
          const lines = source.text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n')
          const page = lines.slice(offset - 1, offset - 1 + limit)
          return ok({ ...stat, offset, text: page.join('\n'), lines: page.length, eof: offset - 1 + page.length >= lines.length })
        } catch {
          signal?.throwIfAborted()
          return denied('此会话的已交付文件暂不可读取。')
        }
      }
      if (endpoint === 'session/prompt') {
        const options = requestArg(args)
        const sessionId = sessionKey(options.sessionId)
        if (typeof options.requestId !== 'string' || !/^[a-f\d-]{36}$/i.test(options.requestId) ||
            (options.mode !== 'queue' && options.mode !== 'steer')) {
          return denied('发送请求缺少有效的操作身份。')
        }
        const body = promptContent(options.content)
        await verifyOwner()
        resourceHandoff.assertPromptAllowed(sessionId)
        upload.assertReady(sessionId, body.files)
        await journal.submit(sessionId, options.requestId, body.message, body.files, options.mode, signal)
        return ok({ accepted: true })
      }
      if (endpoint === 'session/cancel') {
        const sessionId = sessionKey(requestArg(args).sessionId)
        await verifyOwner()
        const state = await cpaWorkbenchApi.readInputs(sessionId)
        const run = state.run
        if (!run || run.run_id !== state.task?.active_run_id || !controlsFor(run).stop) {
          return denied('当前没有可停止的任务。')
        }
        signal?.throwIfAborted()
        await cpaWorkbenchApi.stop(run.run_id, run.current_contract_revision,
          `harness-cancel-${run.run_id}-${run.current_contract_revision}`)
        return ok({ accepted: true })
      }
      if (endpoint === 'userQuestions/answer') {
        if (Object.keys(args).length !== 3 || !('agentId' in args && 'callId' in args && 'answer' in args)) return denied()
        const sessionId = sessionKey(args.agentId)
        await verifyOwner()
        try {
          await answerNativeQuestion(sessionId, args.callId, args.answer, signal ?? new AbortController().signal)
          return ok(true)
        } catch {
          signal?.throwIfAborted()
          return denied('未能确认这次回答。请核对最新问题再操作。')
        } finally {
          journal.refresh(sessionId)
        }
      }
      if (endpoint === '$events/result') {
        if (Object.keys(args).length !== 3 || !('clientId' in args && 'eventId' in args && 'outcome' in args)) return denied()
        await verifyOwner()
        try {
          await approvals.respond(args, signal ?? new AbortController().signal, journal.refresh)
          return ok(undefined)
        } catch {
          signal?.throwIfAborted()
          return denied('未能确认这次选择。请核对当前确认后再操作。')
        }
      }
      if (endpoint === 'session/updateQueue') {
        const options = requestArg(args)
        const sessionId = sessionKey(options.sessionId)
        if (request(options.action).kind === 'steer') {
          return denied('星途不支持立即改向。该条消息仍在待处理队列。')
        }
        const operation = readNativeQueueEdit(options.itemId, options.action)
        await verifyOwner()
        signal?.throwIfAborted()
        try {
          await applyQueueOperation(sessionId, operation.revision, operation.intent, signal)
          return ok({ accepted: true })
        } finally {
          journal.refresh(sessionId)
        }
      }
      if (endpoint === 'workspace/initializeDefault') {
        noArgs(args)
        // Settings and native folders are not a CPA workspace. Existing
        // sessions appear in the original ungrouped sidebar, not a fake folder.
        return ok(undefined)
      }
      return denied('此项操作还未接入星途工作台。')
    },
    async *open(channel: string, endpoint: string, payload: unknown, signal: AbortSignal) {
      signal.throwIfAborted()
      if (channel !== '/api') throw new Error('星途工作台不提供此事件通道。')
      const args = remoteArgs(payload)
      if (endpoint === 'speech/follow') {
        noArgs(args)
        yield await speech.catalog(signal)
        await untilAborted(signal)
        return
      }
      if (endpoint === 'workspaceFiles/changes') {
        const sessionId = sessionKey(args.workspaceFileScopeId)
        await verifyOwner()
        await cpaWorkbenchApi.readInputs(sessionId, signal)
        signal.throwIfAborted()
        // A published file is immutable; never watch a Host directory.
        yield { kind: 'ready' }
        await untilAborted(signal)
        return
      }
      if (endpoint === '$events') {
        noArgs(args)
        await verifyOwner()
        signal.throwIfAborted()
        // Handshake and display metadata for an in-process browser carrier;
        // there is no underlying filesystem root or outbound WebSocket.
        const clientId = crypto.randomUUID()
        approvals.open(clientId)
        try {
          yield { type: 'ready', clientId, host: { home: '/__cpa__' } }
          yield* forwardSessionEvents(clientId, signal)
        } finally {
          approvals.close(clientId)
        }
        return
      } else if (endpoint === 'remoteAccess/follow') {
        noArgs(args)
        yield* access(signal)
        return
      } else if (endpoint === 'session/follow') {
        const options = requestArg(args)
        const id = addressKey(options.address)
        for await (const frame of journal.follow(id, options, signal)) {
          if (frame.type === 'snapshot') remember(id)
          yield frame
        }
        return
      } else if (endpoint === 'session/control') {
        noArgs(args)
        await verifyOwner()
        yield* projections.follow(signal)
        return
      } else if (endpoint === 'workspace/follow') {
        noArgs(args)
        await verifyOwner()
        const archives = await cpaWorkbenchApi.readArchives(signal)
        await verifyOwner()
        signal.throwIfAborted()
        yield { type: 'baseline', value: { items: [], archivedSessionIds: archives.archivedSessionIds.map(sessionKey), pinnedSessionIds: [] } }
      } else {
        throw new Error('此项工作台事件尚未接入星途。')
      }
      await untilAborted(signal)
    },
  }
  function watchRun(sessionId: string, invalidate: () => void) {
    let previous = observations.get(sessionId)
    const onChange = () => {
      const next = observations.get(sessionId)
      if (previous === next) return
      previous = next
      invalidate()
    }
    runListeners.add(onChange)
    return () => { runListeners.delete(onChange) }
  }

  return {
    rpc, fileUpload: { fetch: upload.fetch }, verifyOwner, watchRun, resourceHandoff,
    refreshSession: (sessionId: string) => journal.refresh(sessionId),
    hasSession: (sessionId: string) => owned.has(sessionId),
    runStatus: (sessionId: string) => observations.get(sessionId)?.status,
  }
}
