import type { StudentExecution, StudentToolCategory } from '../../../../src/api/agentTask'
import type { createExecutionActivity } from '../../integration/cpa/execution-activity'
import { isSettledExecution, toStudentExecution } from '../../integration/cpa/public-events'
import { elapsedLabel } from '../../integration/cpa/run-time'
import type { ReactRuntime, SessionSeat, SlotContext } from '../../integration/harness/slots'

const labels: Readonly<Record<string, string>> = {
  queued: '等待执行', planning: '正在处理', planned: '正在处理', running: '正在处理',
  waiting_input: '等待你补充', waiting_authorization: '等待你确认',
  pause_requested: '正在暂停', paused: '已暂停',
  steps_completed: '正在整理结果', finalizing: '正在整理结果',
  completed: '已完成', partial: '部分完成', failed: '未完成', cancelled: '已停止',
  needs_reconciliation: '未完成',
}
const toolLabels: Record<StudentToolCategory, string> = {
  attachments: '查看附件', attachment: '读取附件', image: '查看图片', web: '搜索公开资料', learning: '查找学习资料',
}

type TailSeat = { turn?: { end?: { data?: { reason?: { kind?: unknown; execution?: unknown } } } } }

export function registerExecutionActivity(ctx: SlotContext, react: ReactRuntime, store: ReturnType<typeof createExecutionActivity>) {
  const { createElement: h, useEffect, useState } = react
  function activityRows(view: StudentExecution) {
    const visible = new Map<string, StudentExecution['activities'][number]>()
    for (const item of view.activities) {
      if (item.kind === 'progress') visible.set(`message-${item.sequence}`, item)
      else if (item.state === 'started' || visible.has(item.id)) visible.set(item.id, item)
    }
    return [...visible].map(([key, item]) => item.kind === 'progress'
      ? h('li', { key, 'data-cpa-progress': true }, item.text)
      : h('li', { key, 'data-cpa-tool-state': item.state },
        toolLabels[item.category], h('small', null, item.state === 'started'
          ? isSettledExecution(view.status) ? '未确认返回' : '进行中'
          : item.state === 'unavailable' ? '未取得结果' : '已返回')))
  }

  function summary(view: StudentExecution, ms: number | undefined) {
    const time = elapsedLabel(ms)
    return [labels[view.status] ?? '状态待确认', time ? h('small', { key: 'time' }, `总历时 ${time}`) : null]
  }

  function Live({ sessionId }: SessionSeat) {
    const [, setReading] = useState(0)
    const reading = sessionId ? store.current(sessionId) : undefined
    const view = reading?.view
    const live = !!view && !isSettledExecution(view.status)
    const ticking = live && view?.status !== 'needs_reconciliation' && view?.elapsed_ms !== undefined
    useEffect(() => {
      if (!sessionId) return
      const read = () => setReading(value => value + 1)
      const stop = store.watch(sessionId, read)
      read()
      return stop
    }, [sessionId])
    useEffect(() => {
      if (!ticking) return
      const timer = window.setInterval(() => setReading(value => value + 1), 1000)
      return () => window.clearInterval(timer)
    }, [ticking])
    if (!reading || !view || !live) return null
    const ms = ticking && view.elapsed_ms !== undefined
      ? view.elapsed_ms + Math.max(0, Math.floor(performance.now() - reading.measuredAt)) : undefined
    const rows = activityRows(view)
    const [status, elapsed] = summary(view, ms)
    return h('section', { className: 'cpa-execution-activity', 'aria-label': '当前任务处理过程', 'data-cpa-execution-status': view.status },
      h('header', null, h('span', { role: 'status' }, status), elapsed), rows.length ? h('ol', null, ...rows) : null)
  }

  function Tail({ turn }: TailSeat) {
    const reason = turn?.end?.data?.reason
    const view = reason?.kind === 'cpa/execution' ? toStudentExecution(reason.execution) : undefined
    if (!view || !isSettledExecution(view.status)) return null
    const rows = activityRows(view)
    const head = summary(view, view.elapsed_ms)
    return rows.length
      ? h('details', { className: 'cpa-execution-activity', 'data-cpa-execution-status': view.status },
        h('summary', null, ...head, h('small', null, '查看处理过程')), h('ol', { 'aria-label': '任务处理过程' }, ...rows))
      : h('div', { className: 'cpa-execution-activity', 'data-cpa-execution-status': view.status }, h('header', null, ...head))
  }
  const dock = 'conversation.input.dock'
  const tail = 'conversation.chat.turnTail'
  ctx.effect(() => ctx.slots.inject(dock, () => ctx.slots.register({ name: dock, id: 'cpa-execution-live' }, Live)), 'CPA live activity')
  ctx.effect(() => ctx.slots.inject(tail, () => ctx.slots.register({ name: tail, id: 'cpa-execution-tail' }, Tail)), 'CPA settled activity')
}
