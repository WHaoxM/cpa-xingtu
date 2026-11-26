import type { AgentRunControlSnapshot, RunInteraction } from '../../../../src/api/agentTask'
import { statusLabel } from '../../../../src/components/agent/agentRunControlModel'
import { answerExecution, controlExecution, controlsFor, readExecution, reviseExecution, type TaskRevision } from '../../integration/cpa/execution'
import { applyQueueOperation } from '../../integration/cpa/queue'
import { registerSessionTab, type ReactRuntime, type SessionSeat, type SlotContext, type TabActions, type TabSeat } from '../../integration/harness/slots'
import { createTaskRevisionCard } from './task-revision'

const id = 'cpa-session-execution'
const title = '任务控制'
const sessionPattern = /^session_[A-Za-z\d_-]{1,96}$/
type State = Awaited<ReturnType<typeof readExecution>>
type Boundary = {
  verifyOwner(): Promise<void>
  watchRun(sessionId: string, invalidate: () => void): () => void
  refreshSession(sessionId: string): void
  runStatus(sessionId: string): string | undefined
  progressFor(sessionId: string, runId: string): string | undefined
  watchProgress(sessionId: string, invalidate: () => void): () => void
  planReviewEnabled(sessionId: string): boolean
  setPlanReview(sessionId: string, enabled: boolean): void
}

export function createExecutionFactory(boundary: Boundary) {
  return (require: (id: string) => unknown) => {
    const react = require('react') as ReactRuntime
    const { createElement: h, useEffect, useRef, useState } = react
    const { Button, Modal } = require('@deepseek-ai/dsh-client-ui-primitives') as { Button: unknown; Modal: unknown }
    const TaskRevisionCard = createTaskRevisionCard(react, Button, Modal)
    const action = (label: string, onClick: () => void, disabled = false, variant = 'outline') => (
      h(Button, { variant, size: 'sm', onClick, disabled }, label)
    )

    function Interaction({ row, run, busy, onAnswer }: {
      row: RunInteraction
      run: AgentRunControlSnapshot
      busy: boolean
      onAnswer(answer: Record<string, unknown>): void
    }) {
      const [draft, setDraft] = useState('')
      const question = row.kind === 'question'
      const questionOptions = row.request.options ?? []
      const plan = question ? undefined : run.current_plan
      return h('section', { className: 'cpa-run-card', 'aria-label': question ? '需要你补充' : '审阅执行计划' },
        h('h3', null, question ? '需要你补充' : `审阅执行计划 · 第 ${row.plan_version} 版`),
        h('p', null, question ? row.request.prompt : plan?.goal_summary),
        plan ? h('ol', null, ...plan.steps.map(step => h('li', { key: step.step_index }, step.goal))) : null,
        !question ? h('p', { className: 'cpa-run-secondary' }, '同意只允许这一个计划版本继续，不会另存正式成果。') : null,
        question && questionOptions.length ? h('div', { className: 'cpa-run-actions' }, ...questionOptions.map(option =>
          h(Button, {
            key: option, variant: 'outline', size: 'sm', disabled: busy,
            onClick: () => { setDraft(option) }, 'aria-pressed': draft === option,
          }, option),
        )) : null,
        !question || row.request.allow_free_text ? h('textarea', {
          value: draft, rows: 3, maxLength: 4000, disabled: busy,
          'aria-label': question ? '你的回答' : '计划修改意见',
          onChange: (event: { currentTarget: HTMLTextAreaElement }) => { setDraft(event.currentTarget.value) },
        }) : null,
        h('div', { className: 'cpa-run-actions' },
          question ? action('提交回答', () => { onAnswer({ text: draft, skip: false }) }, busy || !draft.trim(), 'primary')
            : action('同意执行', () => {
              onAnswer({ decision: 'approve', feedback: draft, plan_sha256: row.plan_sha256 })
            }, busy, 'primary'),
          question ? action('跳过', () => { onAnswer({ text: '', skip: true }) }, busy)
            : action('要求修改', () => {
              onAnswer({ decision: 'changes_requested', feedback: draft, plan_sha256: row.plan_sha256 })
            }, busy || !draft.trim()),
        ),
      )
    }

    function RunView({ sessionId, visible, actions, isSelected }: {
      sessionId: string
      visible: boolean
      actions: TabActions
      isSelected(): boolean
    }) {
      const [state, setState] = useState<State | null>(null)
      const [readError, setReadError] = useState(false)
      const [revision, setRevision] = useState(0)
      const [busy, setBusy] = useState(false)
      const [confirm, setConfirm] = useState('')
      const [notice, setNotice] = useState('')
      const [progress, setProgress] = useState<{ runId: string; message: string } | undefined>(undefined)
      const [planReview, setPlanReview] = useState(boundary.planReviewEnabled(sessionId))
      const actionRequest = useRef<AbortController | null>(null)
      const refresh = () => { setRevision(value => value + 1) }
      useEffect(() => actions.bindCommands({ refresh }), [actions])
      useEffect(() => {
        if (!visible) {
          setState(null)
          setConfirm('')
          setNotice('')
        }
        return () => { actionRequest.current?.abort() }
      }, [visible])
      useEffect(() => {
        if (!visible) return
        const read = new AbortController()
        const readSnapshot = async () => {
          try {
            await boundary.verifyOwner()
            read.signal.throwIfAborted()
            const fresh = await readExecution(sessionId, read.signal)
            await boundary.verifyOwner()
            read.signal.throwIfAborted()
            setState(fresh)
            setReadError(false)
          } catch {
            if (read.signal.aborted) return
            setState(null)
            setReadError(true)
          }
        }
        const unwatch = boundary.watchRun(sessionId, refresh)
        const recheck = () => {
          if (document.visibilityState === 'visible') {
            setState(null)
            refresh()
          }
        }
        document.addEventListener('visibilitychange', recheck)
        void readSnapshot()
        return () => {
          read.abort()
          unwatch()
          document.removeEventListener('visibilitychange', recheck)
        }
      }, [sessionId, visible, revision])

      async function perform(
        send: (signal: AbortSignal) => Promise<unknown>,
        success = '操作已提交。任务是否推进以重新读取的状态为准。',
      ) {
        if (!visible || !isSelected() || actionRequest.current) return false
        const operation = new AbortController()
        actionRequest.current = operation
        setBusy(true)
        setNotice('')
        try {
          await boundary.verifyOwner()
          if (!isSelected()) return false
          operation.signal.throwIfAborted()
          await send(operation.signal)
          if (operation.signal.aborted) return false
          setNotice(success)
          return true
        } catch {
          if (!operation.signal.aborted) setNotice('未能确认本次操作，请先核对最新状态，再决定是否重试。')
          return false
        } finally {
          actionRequest.current = null
          setBusy(false)
          setConfirm('')
          if (!operation.signal.aborted) {
            boundary.refreshSession(sessionId)
            refresh()
          }
        }
      }

      const run = state?.run ?? null
      const runId = run?.run_id
      useEffect(() => {
        const read = () => {
          const message = visible && runId ? boundary.progressFor(sessionId, runId) : undefined
          setProgress(runId && message ? { runId, message } : undefined)
        }
        read()
        if (!visible || !runId) return
        return boundary.watchProgress(sessionId, read)
      }, [sessionId, visible, runId])
      const controls = run ? controlsFor(run) : undefined
      const row = state?.pending
      const confirmKey = run && `${run.run_id}:${run.current_contract_revision}`
      const queue = state?.inboxSize ?? 0
      const queueConfirm = `queue:${state?.taskRevision ?? ''}`
      const queueActions = state && Number.isSafeInteger(state.taskRevision) && (queue || state.queuePaused) ? state : undefined
      return h('section', { className: 'cpa-run-panel', 'aria-label': '本次会话的任务' },
        h('header', { className: 'cpa-run-actions' }, h('h2', null, title), action('重新读取', refresh, busy, 'ghost')),
        readError ? h('p', { role: 'status' }, '暂时无法核对会话任务。') : null,
        !state && !readError ? h('p', { role: 'status' }, '正在读取任务…') : null,
        state ? h('p', { role: 'status' }, state.status
          ? `${run ? '当前任务' : '最近任务'}：${statusLabel(state.status)}`
          : '当前会话没有任务。') : null,
        queue ? h('p', null, `还有 ${queue} 条消息在队列中。`) : null,
        queueActions?.queuePaused ? h('p', { role: 'status' }, '队列已停止；待处理消息保留，只有你继续才会准入。') : null,
        queueActions ? h('div', { className: 'cpa-run-actions', role: 'group', 'aria-label': '队列控制' },
          queueActions.queuePaused ? action('继续处理队列', () => {
            void perform(signal => applyQueueOperation(sessionId, queueActions.taskRevision, { action: 'continue' }, signal))
          }, busy) : null,
          !queueActions.queuePaused && confirm !== queueConfirm
            ? action('停止队列', () => { setConfirm(queueConfirm) }, busy) : null,
          !queueActions.queuePaused && confirm === queueConfirm
            ? action('确认停止队列及当前任务', () => {
              void perform(signal => applyQueueOperation(sessionId, queueActions.taskRevision, { action: 'stop' }, signal))
            }, busy) : null,
          !queueActions.queuePaused && confirm === queueConfirm ? action('返回', () => { setConfirm('') }, busy, 'ghost') : null,
        ) : null,
        progress && progress.runId === runId ? h('p', { className: 'cpa-run-secondary', role: 'status' }, progress.message) : null,
        run?.task_contract ? h(TaskRevisionCard, {
          key: run.run_id, contract: run.task_contract, canRevise: !!controls?.revise, busy,
          save: (edit: TaskRevision) => perform(
            signal => reviseExecution(sessionId, run, edit, signal),
            '已确认同一任务的新版本。是否已重新规划，以最新任务状态为准。',
          ),
        }) : null,
        !row && run && ['waiting_input', 'waiting_authorization'].includes(run.status)
          ? h('p', { className: 'cpa-run-secondary' }, '没有可提交的当前问题或计划版本；请重新读取确认。') : null,
        row && run ? h(Interaction, {
          key: `${row.request_id}:${row.contract_revision}:${row.plan_version}`,
          row, run, busy,
          onAnswer: (answer: Record<string, unknown>) => {
            void perform(signal => answerExecution(sessionId, run, row, answer, signal))
          },
        }) : null,
        run && controls ? h('div', { className: 'cpa-run-actions' },
          controls.pause ? action('请求暂停', () => { void perform(signal => controlExecution(sessionId, run, 'pause', signal)) }, busy) : null,
          controls.resume ? action('继续任务', () => { void perform(signal => controlExecution(sessionId, run, 'resume', signal)) }, busy) : null,
          controls.stop && confirm !== confirmKey ? action('取消任务', () => { setConfirm(confirmKey ?? '') }, busy) : null,
          controls.stop && confirm === confirmKey ? action('确认取消当前任务', () => {
            void perform(signal => controlExecution(sessionId, run, 'stop', signal))
          }, busy) : null,
          controls.stop && confirm === confirmKey ? action('返回', () => { setConfirm('') }, busy, 'ghost') : null,
        ) : null,
        notice ? h('p', { role: 'status' }, notice) : null,
        h('label', { className: 'cpa-run-setting' },
          h('input', {
            type: 'checkbox', checked: planReview, disabled: !state || busy,
            onChange: (event: { currentTarget: HTMLInputElement }) => {
              if (!isSelected()) return
              const enabled = event.currentTarget.checked
              boundary.setPlanReview(sessionId, enabled)
              setPlanReview(enabled)
            },
          }),
          '新消息先审阅计划（仅本页当前会话）',
        ),
      )
    }

    return {
      apply(ctx: SlotContext) {
        function Header({ sessionId }: SessionSeat) {
          const [status, setStatus] = useState<string | undefined>(undefined)
          useEffect(() => {
            if (!sessionId) return
            const read = () => { setStatus(boundary.runStatus(sessionId)) }
            const off = boundary.watchRun(sessionId, read)
            read()
            return off
          }, [sessionId])
          if (!sessionId || !sessionPattern.test(sessionId)) return null
          const needsInput = status === 'waiting_input' || status === 'waiting_authorization'
          return action(needsInput ? '任务待处理' : title, () => {
            if (ctx.sidebarRight.mounted.getSnapshot() === sessionId) ctx.sidebarRight.openTab(id)
          }, false, needsInput ? 'outline' : 'toolbar')
        }
        function Panel({ sessionId, useTabInfo }: TabSeat) {
          const { tab } = useTabInfo()
          if (!sessionId || !sessionPattern.test(sessionId)) return null
          return h(RunView, {
            key: sessionId, sessionId, visible: tab.visible, actions: tab.actions,
            isSelected: () => ctx.sidebarRight.mounted.getSnapshot() === sessionId,
          })
        }
        registerSessionTab(ctx, id, id, title, Header, Panel)
      },
    }
  }
}
