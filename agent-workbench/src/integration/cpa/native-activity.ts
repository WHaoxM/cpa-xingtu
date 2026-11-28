import { parseCpaRunTime } from './run-time'

export type WireEntry = {
  type: 'event'
  event: { type: string; seq: number; time: number; data: object; surfaceOp?: 'append' }
}

export type NativeTodo = { content: string; status: 'pending' | 'in_progress' | 'completed' }

type Activity =
  | { sequence: number; time: number; kind: 'progress'; text: string }
  | { sequence: number; time: number; kind: 'todos'; todos: NativeTodo[] }
  | { sequence: number; time: number; kind: 'tool'; id: string; name: string; skill?: string;
      state: 'started' | 'returned' | 'unavailable' }
export type Execution = {
  status: string
  hasReply: boolean
  start?: number
  end?: number
  elapsed?: number
  activities: Activity[]
  deliverables: { path: string }[]
}

export const deliveryPath = /^\/__cpa_deliverables\/(run_[a-f\d]{32})\/(\d{1,16})\/([a-f\d]{24})\/([A-Za-z0-9][A-Za-z0-9_-]{0,71}\.(?:md|txt))$/

// The carrier sees only the approved display categories, not raw native
// tool names, arguments, result bodies, server addresses, or model output.
const publicNames = new Map([
  ['attachments', '查看附件'], ['attachment', 'read'], ['image', 'read_image'],
  ['web', 'web_search'], ['learning', '查找学习资料'], ['mcp_learning', 'MCP · 星途学习资料'],
  ['mcp_resources', 'MCP · 查看资源'], ['mcp_templates', 'MCP · 查看资源模板'], ['mcp_resource', 'MCP · 读取资源'],
  ['approved_skill', 'skill'],
  ['delivery_write', 'write'], ['delivery_present', 'present'],
])

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : undefined
}

function time(value: unknown): number | undefined {
  const ms = typeof value === 'string' ? parseCpaRunTime(value) : NaN
  return Number.isSafeInteger(ms) && ms >= 0 ? ms : undefined
}

export function parseExecution(value: unknown, runId: string | undefined): Execution | undefined {
  const raw = object(value)
  if (!runId || raw?.run_id !== runId || typeof raw.status !== 'string' ||
      typeof raw.has_reply !== 'boolean' || !Array.isArray(raw.activities)) return
  const activities: Activity[] = []
  let sequence = 0
  for (const row of raw.activities) {
    const a = object(row)
    const at = time(a?.occurred_at)
    if (!a || typeof a.sequence !== 'number' || !Number.isSafeInteger(a.sequence) || a.sequence <= sequence || at === undefined) {
      throw new Error('任务活动序号或时间不可核对。')
    }
    sequence = a.sequence
    if (a.kind === 'progress' && typeof a.text === 'string' && a.text.trim()) {
      activities.push({ kind: 'progress', sequence, time: at, text: a.text.slice(0, 160) })
    } else if (a.kind === 'todos' && Array.isArray(a.todos) && a.todos.length <= 12) {
      const todos = a.todos.map((value): NativeTodo => {
        const item = object(value)
        if (typeof item?.content !== 'string' || !item.content.trim() || [...item.content].length > 160 ||
          (item.status !== 'pending' && item.status !== 'in_progress' && item.status !== 'completed')) {
          throw new Error('任务清单未通过公开契约。')
        }
        return { content: item.content, status: item.status }
      })
      activities.push({ kind: 'todos', sequence, time: at, todos })
    } else if (a.kind === 'tool' && typeof a.id === 'string' && /^[a-f\d]{24}$/.test(a.id) &&
      (a.state === 'started' || a.state === 'returned' || a.state === 'unavailable')) {
      const name = typeof a.category === 'string' ? publicNames.get(a.category) : undefined
      if (!name) throw new Error('工作台与服务端的公开工具契约不一致。')
      const skill = name === 'skill' && typeof a.public_name === 'string' && /^[a-z\d]+(?:-[a-z\d]+)*$/.test(a.public_name)
        ? a.public_name : undefined
      if (name === 'skill' && !skill) throw new Error('技能活动没有获准的公开名称。')
      activities.push({ kind: 'tool', sequence, time: at, id: a.id, name, skill, state: a.state })
    } else throw new Error('任务活动未通过公开契约。')
  }
  const elapsed = typeof raw.elapsed_ms === 'number' && Number.isSafeInteger(raw.elapsed_ms) && raw.elapsed_ms >= 0
    ? raw.elapsed_ms : undefined
  const deliverables: Execution['deliverables'] = []
  if (raw.deliverables !== undefined) {
    if (!Array.isArray(raw.deliverables) || raw.deliverables.length > 3) throw new Error('成果引用无法核对。')
    for (const value of raw.deliverables) {
      const path = object(value)?.path
      if (typeof path !== 'string' || deliveryPath.exec(path)?.[1] !== runId) throw new Error('成果不属于本轮。')
      deliverables.push({ path })
    }
  }
  return { status: raw.status, hasReply: raw.has_reply, start: time(raw.started_at), end: time(raw.ended_at), elapsed, activities, deliverables }
}

export function closeActivity(status: string) {
  return status === 'completed' || status === 'partial' || status === 'failed' || status === 'cancelled' ||
    status === 'needs_reconciliation'
}

export function record(seq: number, at: number, type: string, data: object, append = false): WireEntry {
  return { type: 'event', event: { type, seq, time: at, data, ...(append ? { surfaceOp: 'append' } : {}) } }
}

/** Adapt durable public receipts to the original Harness event shapes; the
 * original renderer owns grouping, tool cards, detail state, and collapse. */
export function appendActivity(execution: Execution, rows: WireEntry[], turn: number, identity: string) {
  const calls = new Map<string, number>()
  let step = 1
  for (const activity of execution.activities) {
    const start = rows[rows.length - 1].event.seq + 1
    const at = activity.time
    if (activity.kind === 'progress') {
      rows.push(record(start, at, 'assistant/message', {
        turn, step, stream: [], message: { id: `${identity}-progress-${activity.sequence}`, role: 'assistant',
          source: { provider: '', model: '' }, content: [{ type: 'text', text: activity.text }] },
      }, true))
      rows.push(record(start + 1, at, 'step/end', { turn, step }))
      rows.push(record(start + 2, at, 'step/start', { turn, step: ++step }))
    } else if (activity.kind === 'todos') {
      rows.push(record(start, at, 'todo/write', { todos: activity.todos }))
    } else if (activity.state === 'started') {
      calls.set(activity.id, step)
      rows.push(record(start, at, 'tool/call', { turn, step, callId: activity.id, name: activity.name,
        arguments: activity.skill ? JSON.stringify({ name: activity.skill }) : '{}' }))
    } else {
      const toolStep = calls.get(activity.id)
      if (toolStep === undefined) throw new Error('工具活动没有可核对的调用。')
      calls.delete(activity.id)
      const isError = activity.state === 'unavailable'
      rows.push(record(start, at, 'tool/result', { turn, step: toolStep, message: {
        id: `${identity}-tool-${activity.id}`, role: 'tool', source: { kind: 'tool', callId: activity.id }, toolCallId: activity.id,
        content: activity.skill && !isError ? [] : [{ type: 'text', text: isError ? '本次工具调用没有取得结果。' : '本次工具调用已返回。' }],
        isError,
      } }, true))
    }
  }
  return step
}
