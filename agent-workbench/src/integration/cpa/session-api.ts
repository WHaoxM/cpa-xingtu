import type {
  AgentHistoryMessage,
  AgentSessionCreateData,
} from '../../../../src/api/agent'
import { httpGet, httpPost, httpSend } from '../../../../src/api/adapters/httpAdapter'
import {
  answerRunInteraction,
  bindTaskResources,
  mutateConversationInbox,
  controlAgentRun,
  readConversationInputs,
  readRunInteractions,
  readTaskRun,
  resumeAgentRun,
  submitConversationInput,
  subscribeConversationEvents,
  type ConversationInputBody,
  type ConversationInputReceipt,
  type AgentRunControlRequest,
  type InteractionAnswer,
  type InboxMutation,
  type TaskReference,
} from '../../../../src/api/agentTask'
import { getAgentFileEvents, uploadAgentFile, type AgentFileMeta } from '../../../../src/api/agentMedia'
import { getApiMode } from '../../../../src/api/config'
import { ApiError, type ApiEnvelope } from '../../../../src/api/types'
import { toWorkbenchEvent, type WorkbenchEvent } from './public-events'
import { deliveryPath } from './native-activity'

export type CareerAnalysis = {
  analysis_id: string
  role: string
  region: string
  question: string
  status: 'generating' | 'completed' | 'partial' | 'incomplete'
  retryable: boolean
  result: {
    analysis: string
    sources: { title: string | null; url: string | null; published_at?: string | null }[]
  } | null
}

export type CareerAnalysisPage = { items: CareerAnalysis[]; has_more: boolean }

type SessionCatalogRow = {
  session_id: string
  title: string
  blank: boolean
  created_at: string
  updated_at: string
}

type SessionCatalogPage = { sessions: SessionCatalogRow[]; next_before_session_id: string | null }
type WorkbenchArchive = { archivedSessionIds: string[] }

type HistoryWindow = {
  start: number
  end: number
  preceding_assistants: number
  preceding_activity_rows?: number
  before_message_id: string | null
  before_position?: number | null
}

type HistoryAttachment =
  | { available: true; file_id: string; name: string; bytes: number }
  | { available: false }

type WorkbenchHistoryMessage = AgentHistoryMessage & { input_attachments?: HistoryAttachment[]; execution?: unknown }

function requireHttp() {
  if (getApiMode() !== 'http') throw new Error('Harness 工作台需要已认证的星途后端，不能用演示会话代替。')
}

function readData<T>(reply: ApiEnvelope<T>): T {
  if (!reply.success || reply.data == null) throw new Error(reply.error || '服务未返回有效记录。')
  return reply.data
}

function requireId(value: string) {
  if (!value.trim()) throw new Error('缺少会话、任务或附件标识。')
  return encodeURIComponent(value)
}

function requireOperationKey(key: string) {
  if (!key.trim()) throw new Error('缺少本次用户操作的幂等键。')
  return key
}

/** Every request uses the site's existing authenticated/CSRF-aware adapter. */
export const cpaWorkbenchApi = {
  async listSessions(signal?: AbortSignal) {
    requireHttp()
    const sessions = new Map<string, SessionCatalogRow>()
    let before: string | null = null
    do {
      signal?.throwIfAborted()
      const page: SessionCatalogPage = readData(await httpGet<SessionCatalogPage>('/api/agent/sessions', {
        view: 'workbench', limit: 100, before_session_id: before ?? undefined,
      }))
      signal?.throwIfAborted()
      for (const session of page.sessions) {
        if (sessions.has(session.session_id)) throw new Error('会话目录分页重复，请刷新列表。')
        sessions.set(session.session_id, session)
      }
      const next = page.next_before_session_id
      if (next !== null && (!next || next !== page.sessions[page.sessions.length - 1]?.session_id)) {
        throw new Error('服务未返回可确认的会话目录边界。')
      }
      before = next
    } while (before !== null)
    return [...sessions.values()]
  },

  async createSession() {
    requireHttp()
    const session = readData(await httpPost<AgentSessionCreateData>('/api/agent/session/create', {}))
    requireId(session.session_id)
    return session
  },

  async readArchives(signal?: AbortSignal) {
    requireHttp()
    return readData(await httpGet<WorkbenchArchive>('/api/agent/workbench/archives', undefined, undefined, signal))
  },

  async setArchived(sessionId: string, archived: boolean, signal?: AbortSignal) {
    requireHttp()
    return readData(await httpSend<WorkbenchArchive>('POST',
      `/api/agent/session/${requireId(sessionId)}/workbench/archive`, { archived }, undefined, undefined, signal))
  },

  readInputs: async (sessionId: string, signal?: AbortSignal) => {
    requireHttp()
    requireId(sessionId)
    return readData(await readConversationInputs(sessionId, signal))
  },

  async readSkills(sessionId: string, signal?: AbortSignal) {
    requireHttp()
    return readData(await httpGet<{ skills: { name: string; description: string; modelInvocable: boolean }[] }>(
      `/api/agent/session/${requireId(sessionId)}/workbench/skills`, undefined, undefined, signal,
    ))
  },

  async readDelivery(sessionId: string, path: string, signal?: AbortSignal) {
    requireHttp()
    const matched = deliveryPath.exec(path)
    if (!matched) throw new Error('仅可读取已经交付的文件。')
    const [run, sequence, id, name] = matched.slice(1).map(requireId)
    const content = readData(await httpGet<{ text: string; version: string; bytes: number }>(
      `/api/agent/session/${requireId(sessionId)}/workbench/deliverables/${run}/${sequence}/${id}/${name}`,
      undefined, undefined, signal,
    ))
    if (content.version !== id || typeof content.text !== 'string' || !Number.isSafeInteger(content.bytes) ||
        content.bytes < 1 || content.bytes > 32768) throw new Error('已交付的文件身份无法核对。')
    return content
  },

  async readInputReceipt(sessionId: string, inputId: string, signal?: AbortSignal) {
    requireHttp()
    const sid = requireId(sessionId)
    const receipt = readData(await httpGet<ConversationInputReceipt>(
      `/api/agent/session/${sid}/inputs`, { input_id: inputId }, undefined, signal,
    )).receipt
    if (receipt?.input_id !== inputId) throw new Error('输入接收记录与当前请求不一致。')
    return receipt
  },

  async readOperationReceipt(sessionId: string, key: string, signal?: AbortSignal) {
    requireHttp()
    const sid = requireId(sessionId)
    try {
      const state = readData(await httpGet<ConversationInputReceipt>(
        `/api/agent/session/${sid}/inputs`, undefined,
        { 'Idempotency-Key': requireOperationKey(key), 'Cache-Control': 'no-cache' }, signal,
      ))
      if (!state.receipt?.input_id) throw new Error('服务未确认原发送操作的接收记录。')
      return state
    } catch (error) {
      if (error instanceof ApiError && error.status === 404 && error.body && typeof error.body === 'object' &&
          'code' in error.body && error.body.code === 'INPUT_RECEIPT_NOT_FOUND') return null
      throw error
    }
  },

  async readHistory(sessionId: string, before?: Pick<HistoryWindow, 'before_message_id' | 'before_position'>, signal?: AbortSignal) {
    requireHttp()
    const sid = requireId(sessionId)
    const page = readData(await httpGet<{ messages: WorkbenchHistoryMessage[]; history_window: HistoryWindow }>(
      `/api/agent/session/${sid}/history`, {
        limit: 100, view: 'window', before_message_id: before?.before_message_id,
        before_position: before?.before_position,
      }, undefined, signal,
    ))
    const window = page.history_window
    if (!window || !Number.isSafeInteger(window.start) || !Number.isSafeInteger(window.end) ||
        !Number.isSafeInteger(window.preceding_assistants) || window.start < 0 ||
        window.preceding_assistants < 0 || window.preceding_assistants > window.start ||
        window.end - window.start !== page.messages.length) {
      throw new Error('服务未返回可确认的历史分页边界。')
    }
    if (window.preceding_activity_rows !== undefined && (!Number.isSafeInteger(window.preceding_activity_rows) ||
        window.preceding_activity_rows < 0 || (window.start === 0 && window.preceding_activity_rows !== 0))) {
      throw new Error('服务未返回可确认的原版活动分页边界。')
    }
    const messages = page.messages.map(({ id, message_id, role, content, timestamp, created_at, outcome, parts, metadata, input_attachments, execution }) => {
      const messageId = message_id ?? id
      if (!messageId || (role !== 'user' && role !== 'assistant')) throw new Error('服务未返回有效的历史消息身份。')
      return {
        messageId, role, content, timestamp: timestamp ?? created_at,
        outcome: outcome ?? metadata?.outcome,
        execution,
        inputAttachments: input_attachments,
        legacyAttachmentNames: (parts ?? metadata?.parts_v1 ?? [])
          .flatMap(part => part.type === 'attachment' && part.title ? [part.title] : []),
      }
    })
    if ((window.start === 0 ? null : messages[0]?.messageId) !== window.before_message_id) {
      throw new Error('服务返回的历史分页标记不一致。')
    }
    const position = window.before_position
    if (position !== undefined && (window.start === 0 ? position !== null
      : typeof position !== 'number' || !Number.isSafeInteger(position) || position <= 0)) {
      throw new Error('服务未返回可确认的历史分页位置。')
    }
    return { messages, window }
  },

  async submit(sessionId: string, input: ConversationInputBody, userOperationKey: string) {
    requireHttp()
    requireId(sessionId)
    // A retry uses the same immutable body and key. A reconnect never calls submit.
    return readData(await submitConversationInput(sessionId, input, requireOperationKey(userOperationKey)))
  },

  async changeInbox(sessionId: string, input: InboxMutation, key: string) {
    requireHttp()
    requireId(sessionId)
    return readData(await mutateConversationInbox(sessionId, input, requireOperationKey(key)))
  },

  async readRun(runId: string) {
    requireHttp()
    requireId(runId)
    const run = readData(await readTaskRun(runId)).run
    if (run.run_id !== runId) throw new Error('服务返回的任务与当前请求不一致。')
    return run
  },

  async stop(runId: string, expectedRevision: number, userOperationKey: string) {
    requireHttp()
    requireId(runId)
    return readData(await controlAgentRun(runId, {
      intent: 'cancel', task_id: runId, expected_revision: expectedRevision,
    }, requireOperationKey(userOperationKey)))
  },

  async pause(runId: string, expectedRevision: number) {
    requireHttp()
    requireId(runId)
    return readData(await controlAgentRun(runId, {
      intent: 'pause', task_id: runId, expected_revision: expectedRevision,
    }))
  },

  async resume(runId: string, expectedRevision: number) {
    requireHttp()
    requireId(runId)
    return readData(await resumeAgentRun(runId, expectedRevision))
  },

  async revise(control: AgentRunControlRequest, key: string) {
    requireHttp()
    requireId(control.task_id)
    if (control.intent !== 'revise_goal' && control.intent !== 'supplement') {
      throw new Error('当前操作不是任务修订。')
    }
    return readData(await controlAgentRun(control.task_id, control, requireOperationKey(key)))
  },

  async readInteractions(runId: string, signal?: AbortSignal) {
    requireHttp()
    requireId(runId)
    return readData(await readRunInteractions(runId, signal))
  },

  async answerInteraction(runId: string, answer: InteractionAnswer, userOperationKey: string) {
    requireHttp()
    requireId(runId)
    return readData(await answerRunInteraction(runId, answer, requireOperationKey(userOperationKey)))
  },

  async stageFile(sessionId: string, file: File) {
    requireHttp()
    requireId(sessionId)
    // Store owner/session-bound bytes now; don't mutate the existing composer
    // just because a file was picked, dropped, or removed in the Harness UI.
    const item = await uploadAgentFile(file, { sessionId })
    if (!('session_id' in item) || item.session_id !== sessionId) {
      throw new Error('文件回执与当前星途会话不一致。')
    }
    return item
  },

  async bindComposer(sessionId: string, fileIds: string[], revision: number, key: string) {
    requireHttp()
    requireId(sessionId)
    return readData(await bindTaskResources(
      sessionId, fileIds.map(file_id => ({ file_id })), revision, requireOperationKey(key), 'composer',
    ))
  },

  async bindBusinessReference(sessionId: string, ref: Extract<TaskReference, { task_id: string } | { uri: string }>,
    revision: number, key: string) {
    requireHttp()
    requireId(sessionId)
    return readData(await bindTaskResources(sessionId, [ref], revision, requireOperationKey(key)))
  },

  async retryFile(fileId: string) {
    requireHttp()
    return readData(await httpPost<AgentFileMeta>(`/api/agent/files/${requireId(fileId)}/retry`, {}))
  },

  async readFileEvents(fileId: string, after: number) {
    requireHttp()
    requireId(fileId)
    return getAgentFileEvents(fileId, after)
  },

  async readCareerAnalyses(sessionId: string) {
    requireHttp()
    const sid = requireId(sessionId)
    return readData(await httpGet<CareerAnalysisPage>(
      `/api/career/market-analyses/by-session/${sid}`,
    ))
  },

  async retryCareerAnalysis(sessionId: string, analysisId: string, key: string) {
    requireHttp()
    requireId(sessionId)
    const aid = requireId(analysisId)
    return readData(await httpSend<CareerAnalysisPage>(
      'POST', `/api/career/market-analyses/${aid}/retry`, { session_id: sessionId }, undefined,
      { 'Idempotency-Key': requireOperationKey(key) },
    ))
  },
}

export type FollowOptions = {
  after: number
  signal: AbortSignal
  apply: (event: WorkbenchEvent) => Promise<void> | void
  ready?: () => void
}

export class WorkbenchEventGap extends Error {}

/**
 * Follow a single CPA session and advance only after a frame is applied.
 * The owner/session binding controls the abort signal and stores the last
 * applied cursor; a gap requires read-back, not skipping to the new cursor.
 */
export async function followWorkbenchSession(sessionId: string, options: FollowOptions) {
  requireHttp()
  requireId(sessionId)
  let cursor = options.after
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error('无效的会话事件游标。')
  await subscribeConversationEvents(sessionId, cursor, options.signal, async (frame) => {
    if (options.signal.aborted) return
    if (!Number.isSafeInteger(frame.session_seq) || frame.session_seq < 1) {
      throw new Error('会话事件游标格式不正确。')
    }
    if (frame.session_seq <= cursor) return
    if (frame.session_seq !== cursor + 1) throw new WorkbenchEventGap('会话事件游标不连续。')
    await options.apply(toWorkbenchEvent(frame))
    cursor = frame.session_seq
  }, () => {
    if (!options.signal.aborted) options.ready?.()
  })
  return cursor
}
