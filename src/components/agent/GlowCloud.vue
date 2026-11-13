<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue'

const props = withDefaults(defineProps<{
  background?: boolean
  color?: 'blue' | 'orange'
  followPointer?: boolean
  label?: string
}>(), {
  background: false,
  color: 'orange',
  followPointer: true,
  label: '一朵会漂浮、眨眼和跟随视线的发光云朵',
})

const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '')
const id = (name: string) => `glow-${uid}-${name}`

const root = ref<HTMLDivElement | null>(null)
const floatGroup = ref<SVGGElement | null>(null)
const turnGroup = ref<SVGGElement | null>(null)
const eyesGroup = ref<SVGGElement | null>(null)
const leftEye = ref<SVGGElement | null>(null)
const rightEye = ref<SVGGElement | null>(null)
const shine = ref<SVGEllipseElement | null>(null)
const shadow = ref<SVGEllipseElement | null>(null)

const PUFFS = [
  { cx: 115, cy: 93, r: 43 },
  { cx: 163, cy: 111, r: 39 },
  { cx: 156, cy: 155, r: 31 },
  { cx: 107, cy: 155, r: 35 },
  { cx: 72, cy: 126, r: 34 },
]
const CORE = { x: 80, y: 100, width: 80, height: 65 }
const EYES = { y: 106, w: 18, h: 31, left: 96.5, right: 127.5 }
const CX = 120
const CY = 120
const BOTTOM = 180
const GLANCES = [
  { x: 0, y: 0 },
  { x: -1, y: 0.05 },
  { x: 1, y: -0.05 },
  { x: 0, y: 0 },
  { x: 0.65, y: -0.55 },
  { x: -0.7, y: 0.35 },
]

const about = (x: number, y: number, transform: string) =>
  `translate(${x} ${y}) ${transform} translate(${-x} ${-y})`

let disposeAnimation: (() => void) | null = null

onMounted(() => {
  const element = root.value
  if (!element) return

  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  let reducedMotion = motionQuery.matches
  let inView = false
  const look = { x: 0, y: 0, vx: 0, vy: 0 }
  const target = { x: 0, y: 0 }
  const squish = { p: 0, v: 0 }
  let pointerInside = false
  let nextGlance = 1.2
  let nextBlink = 1.8
  let blinkAt = -1
  let blinkTwice = false
  let winkAt = -1
  let frame = 0
  let last = 0
  let time = 0

  const blinkScale = (since: number, length = 0.16) =>
    since < 0 || since > length ? 1 : 1 - 0.9 * Math.sin((since / length) * Math.PI)

  const draw = () => {
    const float = reducedMotion ? 0 : Math.sin(time * 1.1) * 5
    const breathe = reducedMotion ? 0 : Math.sin(time * 1.1 + Math.PI / 2) * 0.012
    const sy = 1 + breathe - squish.p * 0.12
    const sx = 1 - breathe + squish.p * 0.1
    floatGroup.value?.setAttribute(
      'transform',
      `translate(0 ${float.toFixed(2)}) ${about(CX, BOTTOM, `scale(${sx.toFixed(4)} ${sy.toFixed(4)})`)}`,
    )
    turnGroup.value?.setAttribute(
      'transform',
      `translate(${(look.x * 4).toFixed(2)} ${(look.y * 2).toFixed(2)}) ${about(CX, CY, `rotate(${(look.x * 2.5).toFixed(2)}) scale(${(1 - Math.abs(look.x) * 0.025).toFixed(4)} 1)`)}`,
    )
    eyesGroup.value?.setAttribute('transform', `translate(${(look.x * 12).toFixed(2)} ${(look.y * 7).toFixed(2)})`)
    shine.value?.setAttribute('transform', `translate(${(-look.x * 7).toFixed(2)} ${(-look.y * 3).toFixed(2)})`)

    const both = blinkAt < 0 ? 1 : Math.min(
      blinkScale(time - blinkAt),
      blinkTwice ? blinkScale(time - blinkAt - 0.26) : 1,
    )
    const wink = blinkScale(time - winkAt, 0.34)
    const eyeY = EYES.y + EYES.h / 2
    leftEye.value?.setAttribute('transform', about(EYES.left + EYES.w / 2, eyeY, `scale(1 ${both.toFixed(3)})`))
    rightEye.value?.setAttribute('transform', about(EYES.right + EYES.w / 2, eyeY, `scale(1 ${Math.min(both, wink).toFixed(3)})`))

    const lift = (float + 5) / 10
    shadow.value?.setAttribute('transform', about(CX, 210, `scale(${(1 - lift * 0.12).toFixed(3)} 1)`))
    shadow.value?.setAttribute('opacity', (0.34 - lift * 0.1).toFixed(3))
  }

  const tick = (now: number) => {
    const dt = Math.min(0.05, (now - (last || now)) / 1000)
    last = now
    time += dt

    if (!pointerInside && time > nextGlance) {
      const glance = GLANCES[Math.floor(Math.random() * GLANCES.length)] ?? { x: 0, y: 0 }
      target.x = glance.x
      target.y = glance.y
      nextGlance = time + 1.4 + Math.random() * 2.2
    }
    if (time > nextBlink) {
      blinkAt = time
      blinkTwice = Math.random() < 0.25
      nextBlink = time + 2.4 + Math.random() * 3
    }

    look.vx += ((target.x - look.x) * 70 - look.vx * 13) * dt
    look.vy += ((target.y - look.y) * 70 - look.vy * 13) * dt
    look.x += look.vx * dt
    look.y += look.vy * dt
    squish.v += (-squish.p * 220 - squish.v * 9) * dt
    squish.p += squish.v * dt

    draw()
    frame = window.requestAnimationFrame(tick)
  }

  const start = () => {
    if (frame || reducedMotion || !inView) return
    last = 0
    frame = window.requestAnimationFrame(tick)
  }
  const stop = () => {
    if (frame) window.cancelAnimationFrame(frame)
    frame = 0
    last = 0
  }

  const observer = typeof IntersectionObserver === 'undefined'
    ? null
    : new IntersectionObserver(([entry]) => {
      inView = !!entry?.isIntersecting
      if (inView) start()
      else stop()
    })
  observer?.observe(element)

  const onPointerMove = (event: PointerEvent) => {
    if (!element || !props.followPointer || reducedMotion || event.pointerType === 'touch') return
    const bounds = element.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    pointerInside = true
    target.x = Math.max(-1, Math.min(1, ((event.clientX - bounds.left) / bounds.width - 0.5) * 2.4))
    target.y = Math.max(-1, Math.min(1, ((event.clientY - bounds.top) / bounds.height - 0.5) * 2.4))
  }
  const onPointerLeave = () => {
    pointerInside = false
    target.x = 0
    target.y = 0
    nextGlance = time + 1.2
  }
  const onPointerDown = () => {
    if (reducedMotion) return
    squish.p = 0.9
    squish.v = 0
    winkAt = time + 0.12
    start()
  }
  const onMotionChange = () => {
    reducedMotion = motionQuery.matches
    if (reducedMotion) {
      stop()
      pointerInside = false
      look.x = 0
      look.y = 0
      look.vx = 0
      look.vy = 0
      target.x = 0
      target.y = 0
      squish.p = 0
      squish.v = 0
      blinkAt = -1
      winkAt = -1
      draw()
    } else start()
  }

  const supportsModernMediaListener = typeof motionQuery.addEventListener === 'function'
  if (supportsModernMediaListener) motionQuery.addEventListener('change', onMotionChange)
  else motionQuery.addListener(onMotionChange)
  element.addEventListener('pointermove', onPointerMove)
  element.addEventListener('pointerleave', onPointerLeave)
  element.addEventListener('pointerdown', onPointerDown)
  draw()

  disposeAnimation = () => {
    stop()
    observer?.disconnect()
    if (supportsModernMediaListener) motionQuery.removeEventListener('change', onMotionChange)
    else motionQuery.removeListener(onMotionChange)
    element.removeEventListener('pointermove', onPointerMove)
    element.removeEventListener('pointerleave', onPointerLeave)
    element.removeEventListener('pointerdown', onPointerDown)
  }
})

onBeforeUnmount(() => {
  disposeAnimation?.()
  disposeAnimation = null
})
</script>

<template>
  <div
    ref="root"
    class="glow-cloud"
    :data-bg="props.background ? '' : undefined"
    :data-color="props.color"
    role="img"
    :aria-label="props.label"
  >
    <svg viewBox="0 0 240 240" aria-hidden="true" focusable="false">
      <defs>
        <filter :id="id('goo')" x="0" y="0" width="240" height="240" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="3.5" />
          <feColorMatrix values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 28 -12" />
        </filter>
        <filter :id="id('soft')" x="0" y="0" width="240" height="240" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="7" />
        </filter>
        <filter :id="id('halo')" x="0" y="0" width="240" height="240" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="9" />
        </filter>
        <filter :id="id('edge')" x="0" y="0" width="240" height="240" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="1.6" />
        </filter>
        <filter :id="id('shade')" x="0" y="0" width="240" height="240" filterUnits="userSpaceOnUse">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        <g :id="id('shape')" :filter="`url(#${id('goo')})`">
          <circle v-for="puff in PUFFS" :key="`${puff.cx}-${puff.cy}`" v-bind="puff" />
          <rect v-bind="CORE" />
        </g>
        <mask :id="id('mask')" maskUnits="userSpaceOnUse" x="0" y="0" width="240" height="240">
          <use :href="`#${id('shape')}`" fill="#fff" />
        </mask>
        <linearGradient :id="id('rim')" x1="0" y1="56" x2="0" y2="182" gradientUnits="userSpaceOnUse">
          <stop offset="0" style="stop-color: var(--glw-rim)" />
          <stop offset="1" style="stop-color: var(--glw-white)" />
        </linearGradient>
        <radialGradient :id="id('body')" cx="120" cy="108" r="78" gradientUnits="userSpaceOnUse">
          <stop offset="0" style="stop-color: var(--glw-body-1)" />
          <stop offset="0.6" style="stop-color: var(--glw-body-2)" />
          <stop offset="1" style="stop-color: var(--glw-body-3)" />
        </radialGradient>
        <linearGradient :id="id('eye')" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style="stop-color: var(--glw-white)" />
          <stop offset="1" style="stop-color: var(--glw-eye)" />
        </linearGradient>
        <clipPath :id="id('clip-left')">
          <rect :x="EYES.left" :y="EYES.y" :width="EYES.w" :height="EYES.h" :rx="EYES.w / 2" />
        </clipPath>
        <clipPath :id="id('clip-right')">
          <rect :x="EYES.right" :y="EYES.y" :width="EYES.w" :height="EYES.h" :rx="EYES.w / 2" />
        </clipPath>
      </defs>

      <ellipse ref="shadow" class="glow-cloud__shadow" cx="120" cy="210" rx="54" ry="7" :filter="`url(#${id('shade')})`" />
      <g ref="floatGroup">
        <g ref="turnGroup">
          <use :href="`#${id('shape')}`" class="glow-cloud__halo" :filter="`url(#${id('halo')})`" />
          <use :href="`#${id('shape')}`" class="glow-cloud__edge" :filter="`url(#${id('edge')})`" />
          <g :mask="`url(#${id('mask')})`">
            <rect width="240" height="240" :fill="`url(#${id('rim')})`" />
            <g :filter="`url(#${id('soft')})`" :fill="`url(#${id('body')})`" :transform="`translate(0 2) ${about(CX, CY, 'scale(0.9 0.87)')}`">
              <circle v-for="puff in PUFFS" :key="`body-${puff.cx}-${puff.cy}`" v-bind="puff" />
              <rect v-bind="CORE" />
            </g>
            <ellipse ref="shine" cx="104" cy="80" rx="30" ry="12" fill="#fff" opacity="0.32" :filter="`url(#${id('shade')})`" />
          </g>
          <g ref="eyesGroup">
            <g ref="leftEye">
              <rect :x="EYES.left" :y="EYES.y" :width="EYES.w" :height="EYES.h" :rx="EYES.w / 2" :fill="`url(#${id('eye')})`" />
              <rect :x="EYES.left" :y="EYES.y + 2.5" :width="EYES.w" :height="EYES.h" :rx="EYES.w / 2" class="glow-cloud__eye-shade" fill="none" stroke-width="5" :filter="`url(#${id('edge')})`" :clip-path="`url(#${id('clip-left')})`" />
            </g>
            <g ref="rightEye">
              <rect :x="EYES.right" :y="EYES.y" :width="EYES.w" :height="EYES.h" :rx="EYES.w / 2" :fill="`url(#${id('eye')})`" />
              <rect :x="EYES.right" :y="EYES.y + 2.5" :width="EYES.w" :height="EYES.h" :rx="EYES.w / 2" class="glow-cloud__eye-shade" fill="none" stroke-width="5" :filter="`url(#${id('edge')})`" :clip-path="`url(#${id('clip-right')})`" />
            </g>
          </g>
        </g>
      </g>
    </svg>
  </div>
</template>

<style scoped>
.glow-cloud {
  --glw-sky-top: #e94135;
  --glw-sky-bottom: #fa9842;
  --glw-sky-light: rgba(255, 205, 150, 0.5);
  --glw-white: #fff;
  --glw-rim: #fff9f5;
  --glw-body-1: #f45434;
  --glw-body-2: #fa7342;
  --glw-body-3: #ffb175;
  --glw-eye: #ffe8db;
  --glw-eye-shade: rgba(230, 90, 50, 0.3);
  --glw-halo: rgba(240, 100, 60, 0.2);
  --glw-edge: rgba(220, 80, 40, 0.4);
  --glw-shadow: rgba(170, 50, 20, 0.5);
  --glw-ground: rgba(150, 30, 10, 0.36);
  display: grid;
  place-items: center;
  width: 100%;
  aspect-ratio: 1;
  overflow: visible;
  cursor: pointer;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}
.glow-cloud[data-color='blue'] {
  --glw-sky-top: #2475ea;
  --glw-sky-bottom: #4ac8f5;
  --glw-sky-light: rgba(110, 225, 255, 0.55);
  --glw-rim: #f4fcff;
  --glw-body-1: #06a3ff;
  --glw-body-2: #18b2ff;
  --glw-body-3: #58cdff;
  --glw-eye: #cdeeff;
  --glw-eye-shade: rgba(30, 140, 230, 0.3);
  --glw-halo: rgba(30, 150, 255, 0.2);
  --glw-edge: rgba(20, 120, 240, 0.4);
  --glw-shadow: rgba(10, 90, 200, 0.55);
  --glw-ground: rgba(10, 80, 190, 0.4);
}
.glow-cloud svg { display: block; width: 100%; max-width: 320px; overflow: visible; }
.glow-cloud__halo { fill: var(--glw-halo); }
.glow-cloud__edge { fill: var(--glw-edge); }
.glow-cloud__shadow { fill: var(--glw-shadow); }
.glow-cloud__eye-shade { stroke: var(--glw-eye-shade); }
.glow-cloud[data-bg] {
  --glw-halo: rgba(255, 255, 255, 0.55);
  --glw-edge: rgba(255, 255, 255, 0.3);
  --glw-shadow: var(--glw-ground);
  background:
    radial-gradient(60% 55% at 62% 42%, var(--glw-sky-light), transparent 70%),
    linear-gradient(180deg, var(--glw-sky-top), var(--glw-sky-bottom));
}
:global(:where(.dark, [data-theme='dark'])) .glow-cloud {
  --glw-sky-top: #bf2722;
  --glw-sky-bottom: #ed701d;
  --glw-sky-light: rgba(255, 175, 120, 0.42);
  --glw-ground: rgba(110, 15, 5, 0.5);
}
:global(:where(.dark, [data-theme='dark'])) .glow-cloud[data-color='blue'] {
  --glw-sky-top: #1659c8;
  --glw-sky-bottom: #2aa6e6;
  --glw-sky-light: rgba(90, 205, 255, 0.45);
  --glw-ground: rgba(5, 50, 140, 0.5);
}
:global(:where(.dark, [data-theme='dark'])) .glow-cloud:not([data-bg]) {
  --glw-halo: rgba(255, 255, 255, 0.35);
  --glw-edge: rgba(255, 255, 255, 0.25);
}
</style>
