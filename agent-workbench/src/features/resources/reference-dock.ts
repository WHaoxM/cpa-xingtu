import type { createResourceHandoff } from '../../integration/cpa/resource-handoff'
import type { ReactRuntime, SessionSeat, SlotContext } from '../../integration/harness/slots'

type Handoff = ReturnType<typeof createResourceHandoff>

/** Extend the native composer, without replacing its controls or input store. */
export function registerReferenceDock(
  ctx: SlotContext,
  react: ReactRuntime,
  Button: unknown,
  handoff: Handoff,
  isSelected: (sessionId: string) => boolean,
) {
  const { createElement: h, useEffect, useState } = react
  const dock = 'conversation.input.dock'
  function ReferenceDock({ sessionId }: SessionSeat) {
    const [, invalidate] = useState(0)
    useEffect(() => {
      const redraw = () => invalidate(value => value + 1)
      const off = handoff.subscribe(redraw)
      redraw()
      return off
    }, [sessionId])
    if (!sessionId) return null
    const current = handoff.view(sessionId)
    if (!current.pending && !current.names.length) return null
    return h('section', { className: 'cpa-reference-dock', 'aria-label': '本会话业务资料' },
      current.pending
        ? h('div', { className: 'cpa-reference-dock__row' },
          h('span', null, `链接带来${current.pending}。要关联到此会话吗？`),
          h(Button, {
            variant: 'outline', size: 'sm', disabled: current.busy,
            onClick: () => { void handoff.attach(sessionId, () => isSelected(sessionId)) },
          }, current.busy ? '正在核对…' : '关联到当前会话'),
          h(Button, {
            variant: 'ghost', size: 'sm', disabled: current.busy,
            onClick: () => { if (isSelected(sessionId)) handoff.dismiss(sessionId) },
          }, '不带入'),
        )
        : h('span', null, `本会话当前关联：${current.names.join('、')}。要引用这份资料，请先单独发送问题；新增文件会改变分析焦点。`),
      current.error ? h('p', { role: 'status' }, current.error) : null,
    )
  }
  ctx.effect(() => ctx.slots.inject(dock, () =>
    ctx.slots.register({ name: dock, id: 'cpa-workbench-reference-dock' }, ReferenceDock)),
  'CPA business reference dock')
}
