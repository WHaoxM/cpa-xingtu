import lottie from 'lottie-web'
import robot from '../../../../src/assets/animations/robot-idle.json'
import type { ReactRuntime, SlotContext } from '../../integration/harness/slots'

const eyes = new Set(['L eye', 'R eye'])
const gold = [1, 0.82, 0.45, 1]
const ink = [0.127, 0.095, 0.085, 1]

function recolor(value: unknown, color: number[]) {
  if (!value || typeof value !== 'object') return
  const node = value as Record<string, unknown>
  const paint = node.c as { a?: number; k?: unknown } | undefined
  if ((node.ty === 'fl' || node.ty === 'st') && paint?.a === 0 && Array.isArray(paint.k)) {
    paint.k = [...color]
    return
  }
  for (const child of Object.values(node)) recolor(child, color)
}

function animationData() {
  // The report page continues to load the untouched shared Lottie asset.
  const data = structuredClone(robot)
  for (const layer of data.layers) {
    if (eyes.has(layer.nm)) {
      Object.assign(layer, { cl: 'cpa-mascot-eye' })
      recolor(layer, gold)
    } else if (layer.nm === 'Body') {
      recolor(layer, ink)
    }
  }
  return data
}

const clamp = (n: number) => Math.min(1, Math.max(-1, n))
const keyboard = new Map([
  ['ArrowLeft', [-1, 0]], ['ArrowRight', [1, 0]],
  ['ArrowUp', [0, -1]], ['ArrowDown', [0, 1]],
])

export function registerWorkbenchBrand(ctx: SlotContext, react: ReactRuntime) {
  const { createElement: h, useEffect, useRef, useState } = react
  const mark = 'sidebar.brand.mark'
  const name = 'sidebar.brand.name'
  const footer = 'sidebar.footer.action'
  ctx.effect(() => ctx.slots.inject(mark, () => ctx.slots.register<{ size: number }>(
    { name: mark, id: 'cpa-star-map' },
    ({ size }) => h('svg', { className: 'cpa-star-map', viewBox: '0 0 48 48', width: size, height: size, 'aria-hidden': true },
      h('rect', { x: 1, y: 1, width: 46, height: 46, rx: 13, fill: 'var(--cpa-marker)' }),
      h('path', { d: 'M11.5 31.5c5.7 0 8.7-3.4 12.5-7.5 3.8-4.1 6.8-7.5 12.5-7.5M24 24c3.8 4.1 6.8 7.5 12.5 7.5',
        fill: 'none', stroke: 'white', strokeWidth: 2.6, strokeLinecap: 'round' }),
      h('circle', { cx: 11.5, cy: 31.5, r: 3.1, fill: 'var(--cpa-gold)' }),
      h('circle', { cx: 36.5, cy: 16.5, r: 3.1, fill: 'white' }),
      h('circle', { cx: 36.5, cy: 31.5, r: 3.1, fill: '#f09078' }),
    ),
  )), 'Xingtu star map')
  ctx.effect(() => ctx.slots.inject(name, () => ctx.slots.register(
    { name, id: 'cpa-wordmark' },
    () => h('span', { className: 'cpa-workbench-wordmark' }, '星途', h('small', null, 'AGENT 工作台')),
  )), 'Xingtu wordmark')

  function Mascot({ wide }: { wide: boolean }) {
    const button = useRef<HTMLButtonElement | null>(null)
    const drawing = useRef<HTMLSpanElement | null>(null)
    const tip = useRef<HTMLElement | null>(null)
    const [open, setOpen] = useState(false)

    function look(x: number, y: number) {
      const el = drawing.current
      if (!el) return
      el.style.setProperty('--cpa-eye-x', `${Math.round(x * 3.5 * 100) / 100}px`)
      el.style.setProperty('--cpa-eye-y', `${Math.round(y * 3.5 * 100) / 100}px`)
      el.style.setProperty('--cpa-head-tilt', `${x * 5}deg`)
    }

    useEffect(() => {
      const holder = drawing.current
      if (!holder) return
      const motion = matchMedia('(prefers-reduced-motion: reduce)')
      const anim = lottie.loadAnimation({
        container: holder, renderer: 'svg', animationData: animationData(),
        loop: true, autoplay: !motion.matches,
      })
      function syncMotion() {
        if (motion.matches) { anim.goToAndStop(0, true); look(0, 0) }
        else anim.play()
      }
      let raf = 0
      let point = { x: 0, y: 0 }
      const move = (event: PointerEvent) => {
        if (motion.matches || event.pointerType === 'touch') return
        point = { x: event.clientX, y: event.clientY }
        if (raf) return
        raf = requestAnimationFrame(() => {
          raf = 0
          if (!button.current) return
          const box = holder.getBoundingClientRect()
          look(clamp((point.x - box.left - box.width / 2) / 145),
               clamp((point.y - box.top - box.height / 2) / 145))
        })
      }
      const reset = () => {
        if (raf) cancelAnimationFrame(raf)
        raf = 0
        look(0, 0)
      }
      document.addEventListener('pointermove', move, { passive: true })
      document.documentElement.addEventListener('pointerleave', reset)
      window.addEventListener('blur', reset)
      motion.addEventListener('change', syncMotion)
      return () => {
        reset()
        motion.removeEventListener('change', syncMotion)
        window.removeEventListener('blur', reset)
        document.documentElement.removeEventListener('pointerleave', reset)
        document.removeEventListener('pointermove', move)
        anim.destroy()
      }
    }, [])

    return h('div', { className: 'cpa-mascot' },
      h('button', {
        ref: button, className: 'cpa-mascot-button', type: 'button', 'aria-label': '星途小助手',
        'aria-expanded': open, 'aria-controls': 'cpa-mascot-tip', title: '星途小助手',
        onKeyDown: (event: KeyboardEvent) => {
          const step = keyboard.get(event.key)
          if (!step) return
          event.preventDefault()
          look(step[0] ?? 0, step[1] ?? 0)
        },
        onBlur: () => look(0, 0),
        onClick: () => {
          const panel = tip.current
          if (!panel || !button.current) return
          if (panel.matches(':popover-open')) panel.hidePopover()
          else {
            const box = button.current.getBoundingClientRect()
            panel.style.setProperty('--cpa-tip-left', `${Math.max(10, Math.min(box.left, innerWidth - 280))}px`)
            panel.style.setProperty('--cpa-tip-bottom', `${innerHeight - box.top + 8}px`)
            panel.showPopover()
          }
        },
      },
      h('span', { ref: drawing, className: 'cpa-mascot-drawing', 'aria-hidden': true }),
      wide ? h('span', { className: 'cpa-mascot-copy' }, h('strong', null, '星途小助手'), h('small', null, '点我看看')) : null),
      h('aside', {
        ref: tip, popover: 'auto', id: 'cpa-mascot-tip', className: 'cpa-mascot-tip',
        onToggle: () => setOpen(tip.current?.matches(':popover-open') ?? false),
      },
      h('strong', null, '你好，我在这里。'),
      h('p', null, '从左栏打开旧对话，在输入区加上资料，再到右上角查看任务和职业成果。'),
      h('span', null, '也可以用方向键让我看看四周。')),
    )
  }
  ctx.effect(() => ctx.slots.inject(footer, () => ctx.slots.register(
    { name: footer, id: 'cpa-companion' }, Mascot,
  )), 'Xingtu companion')
}
