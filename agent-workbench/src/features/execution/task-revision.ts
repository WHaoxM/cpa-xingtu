import type { AgentRunControlSnapshot } from '../../../../src/api/agentTask'
import type { TaskRevision } from '../../integration/cpa/execution'
import type { ReactRuntime } from '../../integration/harness/slots'

type Contract = NonNullable<AgentRunControlSnapshot['task_contract']>
type Edit = { version: number; goal: string; original: readonly string[]; mode: string; text: string }
type Props = {
  contract: Contract
  canRevise: boolean
  busy: boolean
  save(edit: TaskRevision): Promise<boolean>
}

/** The CPA form only; the original Harness provides the dialog, buttons and focus management. */
export function createTaskRevisionCard(react: ReactRuntime, Button: unknown, Modal: unknown) {
  const { createElement: h, useState } = react
  return function TaskRevisionCard({ contract, canRevise, busy, save }: Props) {
    const [edit, setEdit] = useState<Edit | null>(null)
    const [failed, setFailed] = useState(false)
    const current = edit?.mode.startsWith('constraint:')
      ? edit.original[Number(edit.mode.slice('constraint:'.length))] : undefined
    const stale = edit !== null && edit.version !== contract.revision
    const limit = edit?.mode === 'goal' ? 2000 : 1000
    const value = edit?.text.trim() ?? ''
    const valid = !!edit && !!value && value.length <= limit && !value.includes('\x00') &&
      (edit.mode === 'goal' ? value !== edit.goal
        : !edit.original.includes(value) && (current !== undefined || (edit.mode === 'add' && edit.original.length < 64)))

    function begin() {
      setFailed(false)
      setEdit({
        version: contract.revision, goal: contract.goal,
        original: [...contract.constraints], mode: 'goal', text: contract.goal,
      })
    }

    async function submit() {
      if (!edit || stale || !valid || busy || !canRevise) return
      const result = edit.mode === 'goal' ? { kind: 'goal' as const, value }
        : current !== undefined ? { kind: 'replaceConstraint' as const, previous: current, value }
          : { kind: 'addConstraint' as const, value }
      setFailed(false)
      if (await save(result)) setEdit(null)
      else setFailed(true)
    }

    function close() { if (!busy) setEdit(null) }

    return h('section', { className: 'cpa-run-card', 'aria-label': '当前任务目标与约束' },
      h('div', { className: 'cpa-run-actions' },
        h('h3', null, `任务目标 · 版本 ${contract.revision}`),
        canRevise ? h(Button, { variant: 'outline', size: 'sm', disabled: busy, onClick: begin }, '修订任务') : null,
      ),
      h('p', null, contract.goal),
      contract.constraints.length
        ? h('details', null, h('summary', null, '当前约束'),
          h('ul', null, ...contract.constraints.map(text => h('li', { key: text }, text)))) : null,
      edit ? h(Modal, {
        open: true, onClose: close, title: '修订当前任务', closeLabel: '关闭修订',
        description: `正在编辑版本 ${edit.version}。确认后仍是同一个任务；原计划可能失效，不会修改排队消息。`,
        footer: h('div', { className: 'cpa-run-actions' },
          h(Button, { variant: 'ghost', disabled: busy, onClick: close }, '返回'),
          h(Button, { variant: 'primary', disabled: busy || stale || !valid || !canRevise, onClick: () => { void submit() } },
            busy ? '正在核对…' : '确认修订'),
        ),
      }, h('div', { className: 'cpa-task-revision' },
        stale ? h('p', { role: 'status' }, '任务契约已更新。请重新打开后按最新版本修订。') : null,
        failed && !stale ? h('p', { role: 'status' }, '未能确认修订。请先核对最新任务版本，再决定是否重试。') : null,
        !stale && !canRevise ? h('p', { role: 'status' }, '当前状态不允许修订。') : null,
        h('label', null, '修订项目', h('select', {
          value: edit.mode, disabled: stale || busy || !canRevise,
          onChange: (event: { currentTarget: HTMLSelectElement }) => {
            const mode = event.currentTarget.value
            const text = mode === 'goal' ? edit.goal
              : mode.startsWith('constraint:') ? edit.original[Number(mode.slice('constraint:'.length))] ?? '' : ''
            setEdit({ ...edit, mode, text })
          },
        },
        h('option', { value: 'goal' }, '修改任务目标'),
        h('option', { value: 'add', disabled: edit.original.length >= 64 }, '新增约束'),
        ...edit.original.map((text, i) => h('option', { key: text, value: `constraint:${i}` }, `修改约束 ${i + 1}：${text}`)),
        )),
        h('label', null, edit.mode === 'goal' ? '任务目标' : '约束内容', h('textarea', {
          value: edit.text, rows: 4, maxLength: limit, disabled: busy,
          readOnly: stale || !canRevise, 'data-modal-autofocus': '',
          onChange: (event: { currentTarget: HTMLTextAreaElement }) => { setEdit({ ...edit, text: event.currentTarget.value }) },
        })),
        edit.mode !== 'goal' && edit.original.includes(value) ? h('p', { role: 'status' }, '此约束已存在，请输入不同的内容。') : null,
      )) : null,
    )
  }
}
