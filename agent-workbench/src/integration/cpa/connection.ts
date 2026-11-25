import { currentAccount } from '../../../../src/api/auth'
import { createHistoryJournal } from './history-journal'
import { cpaWorkbenchApi } from './session-api'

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

function readRequestArgs(payload: unknown): readonly unknown[] {
  if (payload === null || typeof payload !== 'object' || !('args' in payload) || !Array.isArray(payload.args)) {
    throw new Error('原版工作台操作格式不正确。')
  }
  return payload.args
}

function request(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('原版工作台请求参数无效。')
  return value as Record<string, unknown>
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
  return { message, files }
}

const grantFor = (id: string) => ({
  resource: { kind: 'session', id },
  actions: ['session/cancel', 'session/follow', 'session/page', 'session/prompt'],
})

/**
 * A browser-local carrier for upstream Connection, never a generic RPC proxy.
 * Whitelist only calls implemented on the CPA boundary. There is no fallback
 * to an upstream Host, its cookie, a shell or an API endpoint derived from RPC
 * input. A CPA account is required on each fresh generation.
 */
export function makeCpaConnection() {
  const journal = createHistoryJournal()
  const owned = new Set<string>()
  const accessListeners = new Set<() => void>()
  const remember = (id: string) => {
    if (owned.has(id)) return
    owned.add(id)
    accessListeners.forEach(listener => listener())
  }
  async function* access(signal: AbortSignal) {
    const sessions = await cpaWorkbenchApi.listSessions()
    signal.throwIfAborted()
    for (const row of sessions) remember(sessionKey(row.session_id))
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
  return {
    async call(channel: string, endpoint: string, payload: unknown, signal?: AbortSignal) {
      signal?.throwIfAborted()
      if (channel !== '/api') return denied()
      const args = readRequestArgs(payload)
      if (endpoint === 'settings/describe') {
        // No writable Host configuration, model keys or local preferences
        // document are exposed by this carrier. Upstream UI uses its defaults.
        return ok({ writable: false, hasDocument: false, namespaces: [] })
      }
      if (endpoint === 'session/list') {
        const sessions = await cpaWorkbenchApi.listSessions()
        signal?.throwIfAborted()
        return ok({
          items: sessions.map(session => {
            remember(sessionKey(session.session_id))
            const updatedAt = Date.parse(session.updated_at ?? session.created_at ?? '')
            return {
              sessionId: session.session_id,
              updatedAt: Number.isFinite(updatedAt) ? updatedAt : 0,
              blank: session.message_count === 0 && !session.title,
              running: false,
              agentAvailable: false,
              ...(session.title ? {
                projections: { kind: 'cached', asOfSeq: -1, values: { title: session.title } },
              } : {}),
            }
          }),
        })
      }
      if (endpoint === 'session/create') {
        const options = request(args[0])
        if (options.cwd !== undefined || options.workspaceId !== undefined || options.agentPreset !== undefined) {
          return denied('星途会话不使用本机目录或额外的智能体预设。')
        }
        const created = await cpaWorkbenchApi.createSession()
        remember(sessionKey(created.session_id))
        signal?.throwIfAborted()
        return ok({ sessionId: created.session_id })
      }
      if (endpoint === 'session/page') {
        const options = request(args[0])
        return ok(await journal.page(addressKey(options.address), options, signal ?? new AbortController().signal))
      }
      if (endpoint === 'session/prompt') {
        const options = request(args[0])
        const sessionId = sessionKey(options.sessionId)
        if (typeof options.requestId !== 'string' || !/^[a-f\d-]{36}$/i.test(options.requestId) ||
            (options.mode !== 'queue' && options.mode !== 'steer')) {
          return denied('发送请求缺少有效的操作身份。')
        }
        const body = promptContent(options.content)
        await journal.submit(sessionId, options.requestId, body.message, body.files, options.mode, signal)
        return ok({ accepted: true })
      }
      if (endpoint === 'session/cancel') {
        const sessionId = sessionKey(request(args[0]).sessionId)
        const state = await cpaWorkbenchApi.readInputs(sessionId)
        const run = state.run
        if (!run || run.run_id !== state.task?.active_run_id) return denied('当前没有可停止的任务。')
        signal?.throwIfAborted()
        await cpaWorkbenchApi.stop(run.run_id, run.current_contract_revision,
          `harness-cancel-${run.run_id}-${run.current_contract_revision}`)
        return ok({ accepted: true })
      }
      if (endpoint === 'workspace/initializeDefault' && args.length <= 1) {
        // Settings and native folders are not a CPA workspace. Existing
        // sessions appear in the original ungrouped sidebar, not a fake folder.
        return ok(undefined)
      }
      return denied('此项操作还未接入星途工作台。')
    },
    async *open(channel: string, endpoint: string, payload: unknown, signal: AbortSignal) {
      signal.throwIfAborted()
      if (channel !== '/api') throw new Error('星途工作台不提供此事件通道。')
      const args = endpoint === '$events' ? [] : readRequestArgs(payload)
      if (endpoint === '$events') {
        // The reserved lifecycle channel sends { args: {} }, not the
        // positional args array used by generated domain methods.
        if (payload === null || typeof payload !== 'object' || !('args' in payload) ||
            payload.args === null || typeof payload.args !== 'object' ||
            Array.isArray(payload.args) || Object.keys(payload.args).length !== 0) {
          throw new Error('原版工作台连接请求格式不正确。')
        }
        await currentAccount()
        signal.throwIfAborted()
        // Handshake and display metadata for an in-process browser carrier;
        // there is no underlying filesystem root or outbound WebSocket.
        yield { type: 'ready', clientId: crypto.randomUUID(), host: { home: '/__cpa__' } }
      } else if (endpoint === 'remoteAccess/follow') {
        yield* access(signal)
        return
      } else if (endpoint === 'session/follow') {
        const options = request(args[0])
        const id = addressKey(options.address)
        for await (const frame of journal.follow(id, options, signal)) {
          if (frame.type === 'snapshot') remember(id)
          yield frame
        }
        return
      } else if (endpoint === 'session/control') {
        yield { type: 'baseline', value: { projections: {} } }
      } else if (endpoint === 'workspace/follow') {
        yield { type: 'baseline', value: { items: [], archivedSessionIds: [], pinnedSessionIds: [] } }
      } else {
        throw new Error('此项工作台事件尚未接入星途。')
      }
      await untilAborted(signal)
    },
  }
}
