import { currentAccount } from '../../../../src/api/auth'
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

/**
 * A browser-local carrier for upstream Connection, never a generic RPC proxy.
 * Whitelist only calls implemented on the CPA boundary. There is no fallback
 * to an upstream Host, its cookie, a shell or an API endpoint derived from RPC
 * input. A CPA account is required on each fresh generation.
 */
export function makeCpaConnection() {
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
      if (endpoint !== '$events') readRequestArgs(payload)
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
        yield { type: 'baseline', owner: false, grants: [] }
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
