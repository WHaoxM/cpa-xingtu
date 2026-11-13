<script setup lang="ts">
import { computed as computedRef, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { getAgentArtifact, type AgentArtifactDetail } from '@/api/agent'
import type { ArtifactRef } from '@/types'
import { renderMarkdown } from '@/utils/markdown'

const props = defineProps<{ artifact: ArtifactRef }>()
const emit = defineEmits<{ close: [] }>()

const panelRef = ref<HTMLElement>()
const closeButtonRef = ref<HTMLButtonElement>()
const detail = ref<AgentArtifactDetail | null>(null)
const detailLoading = ref(false)
const detailUnavailable = ref(false)
const panelWidth = ref(640)
const narrowLayout = ref(false)
let requestSequence = 0
let resizeStart: { pointerX: number; width: number } | null = null

const shownArtifact = computedRef(() => detail.value ?? props.artifact)
const preview = computedRef(() => {
  const value = shownArtifact.value.preview
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null
})
const content = computedRef(() => detail.value?.content ?? null)
const bodyHtml = computedRef(() => content.value?.body ? renderMarkdown(content.value.body, { studentTables: true }) : '')
const steps = computedRef(() => content.value?.steps ?? [])
const sourceLabel = computedRef(() => content.value?.source?.label || '')

const kindLabels: Record<string, string> = {
  portrait: '能力画像',
  match: '人岗匹配',
  match_result: '人岗匹配',
  career_report: '职业报告',
  action_plan: '行动计划',
  file: '文件',
  pipeline_task: '管线任务',
}
const statusLabels: Record<string, string> = {
  pending: '待处理',
  running: '处理中',
  needs_input: '待用户确认',
  partial: '部分完成',
  completed: '已完成',
  failed: '失败',
  unverified: '待核验',
}
const kindLabel = computedRef(() => kindLabels[shownArtifact.value.kind] || '成果物')
const statusLabel = computedRef(() => statusLabels[shownArtifact.value.status] || shownArtifact.value.status || '待核验')

function artifactFacts(): Array<{ label: string; value: string }> {
  const value = preview.value
  if (!value) return []
  const rows: Array<{ label: string; value: string }> = []
  const add = (label: string, item: unknown) => {
    if (item == null || item === '') return
    if (Array.isArray(item)) {
      const texts = item.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim())
      if (texts.length) rows.push({ label, value: texts.join('、') })
      return
    }
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      rows.push({ label, value: String(item) })
    }
  }

  if (value.type === 'portrait_preview') {
    const scores = value.scores
    if (scores && typeof scores === 'object' && !Array.isArray(scores)) {
      for (const [key, score] of Object.entries(scores as Record<string, unknown>)) {
        add(({ d1: '基础素质', d2: '专业技能', d3: '项目经验', d4: '综合潜力' } as Record<string, string>)[key] || key, score)
      }
    }
    add('已有优势', value.strengths)
    add('优先改进', value.weaknesses)
  } else if (value.type === 'match_preview') {
    add('匹配分', value.total_score)
    add('覆盖率', value.coverage == null ? null : `${value.coverage}%`)
    add('硬约束', value.hard_pass === false ? '未通过' : value.hard_pass === true ? '通过' : null)
    add('能力差距', value.gaps)
  } else if (value.type === 'report_preview') {
    add('报告章节', value.chapters)
    add('内容长度', value.word_count == null ? null : `${Number(value.word_count).toLocaleString('zh-CN')} 字`)
  } else if (value.type === 'plan_preview') {
    const total = Number(value.steps || 0)
    if (total > 0) add('计划进度', `${Number(value.completed || 0)} / ${total} 步`)
    add('预计周期', value.duration)
  }
  return rows
}

function formattedDate(raw?: string | null): string {
  if (!raw) return ''
  const date = new Date(raw)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

watch(() => props.artifact.artifact_id, async (artifactId) => {
  const sequence = ++requestSequence
  detail.value = null
  detailUnavailable.value = false
  detailLoading.value = false
  if (!artifactId) return

  detailLoading.value = true
  try {
    const fetched = await getAgentArtifact(artifactId)
    if (sequence !== requestSequence) return
    if (fetched && fetched.artifact_id !== artifactId) throw new Error('成果物身份不一致')
    detail.value = fetched
    detailUnavailable.value = !fetched
  } catch {
    if (sequence !== requestSequence) return
    detailUnavailable.value = true
  } finally {
    if (sequence === requestSequence) detailLoading.value = false
  }
}, { immediate: true })

function updateLayout() {
  narrowLayout.value = window.matchMedia('(max-width: 767px)').matches
  if (!narrowLayout.value) panelWidth.value = clampWidth(panelWidth.value)
}

function maxPanelWidth(): number {
  return Math.max(480, Math.min(960, window.innerWidth - 704))
}

function clampWidth(width: number): number {
  return Math.max(480, Math.min(maxPanelWidth(), width))
}

function resizePointerDown(event: PointerEvent) {
  if (narrowLayout.value) return
  event.preventDefault()
  resizeStart = { pointerX: event.clientX, width: panelWidth.value }
  window.addEventListener('pointermove', resizePointerMove)
  window.addEventListener('pointerup', resizePointerUp, { once: true })
  window.addEventListener('pointercancel', resizePointerUp, { once: true })
}

function resizePointerMove(event: PointerEvent) {
  if (!resizeStart) return
  panelWidth.value = clampWidth(resizeStart.width + resizeStart.pointerX - event.clientX)
}

function resizePointerUp() {
  resizeStart = null
  window.removeEventListener('pointermove', resizePointerMove)
  window.removeEventListener('pointerup', resizePointerUp)
  window.removeEventListener('pointercancel', resizePointerUp)
}

function resizeByKeyboard(event: KeyboardEvent) {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  event.preventDefault()
  panelWidth.value = clampWidth(panelWidth.value + (event.key === 'ArrowLeft' ? 24 : -24))
}

function trapPanelFocus(event: KeyboardEvent) {
  if (!narrowLayout.value || event.key !== 'Tab') return
  const panel = panelRef.value
  if (!panel) return
  const focusable = Array.from(panel.querySelectorAll<HTMLElement>(
    'button:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])',
  )).filter(element => element.offsetParent !== null)
  if (!focusable.length) {
    event.preventDefault()
    closeButtonRef.value?.focus()
    return
  }
  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && (document.activeElement === last || !panel.contains(document.activeElement))) {
    event.preventDefault()
    first.focus()
  }
}

onMounted(() => {
  updateLayout()
  let restoredWidth = false
  try {
    const savedWidth = Number(window.sessionStorage.getItem('agent-artifact-panel-width'))
    if (Number.isFinite(savedWidth) && savedWidth >= 480) {
      panelWidth.value = clampWidth(savedWidth)
      restoredWidth = true
    }
  } catch { /* Optional panel sizing preference. */ }
  if (!restoredWidth) panelWidth.value = clampWidth(640)
  window.addEventListener('resize', updateLayout)
  void nextTick(() => closeButtonRef.value?.focus())
})

watch(panelWidth, width => {
  try { window.sessionStorage.setItem('agent-artifact-panel-width', String(width)) } catch { /* Optional panel sizing preference. */ }
})

onBeforeUnmount(() => {
  requestSequence++
  resizePointerUp()
  window.removeEventListener('resize', updateLayout)
})
</script>

<template>
  <div class="agent-artifact-layer" :style="{ width: `${panelWidth}px` }" @keydown.esc="emit('close')">
    <button class="agent-artifact-layer__scrim" type="button" aria-label="返回对话" @click="emit('close')" />
    <aside
      ref="panelRef"
      class="agent-artifact-panel"
      :role="narrowLayout ? 'dialog' : 'complementary'"
      :aria-modal="narrowLayout ? 'true' : undefined"
      aria-label="成果详情"
      @keydown="trapPanelFocus"
      @keydown.esc="emit('close')"
    >
      <div
        class="agent-artifact-panel__resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整成果面板宽度"
        :aria-valuemin="320"
        :aria-valuemax="maxPanelWidth()"
        :aria-valuenow="panelWidth"
        tabindex="0"
        @pointerdown="resizePointerDown"
        @keydown="resizeByKeyboard"
      >
        <span />
      </div>

      <header class="agent-artifact-panel__header">
        <div class="agent-artifact-panel__heading">
          <Icon icon="lucide:box" :width="17" aria-hidden="true" />
          <div>
            <p class="agent-artifact-panel__eyebrow">{{ kindLabel }} · {{ statusLabel }}</p>
            <h2>{{ shownArtifact.title || kindLabel }}</h2>
          </div>
        </div>
        <button ref="closeButtonRef" type="button" aria-label="关闭成果详情并返回对话" @click="emit('close')">
          <Icon icon="lucide:x" :width="17" aria-hidden="true" />
        </button>
      </header>

      <div class="agent-artifact-panel__body">
        <p v-if="detailLoading" class="agent-artifact-panel__notice" role="status">正在核验成果详情…</p>
        <p v-else-if="detailUnavailable" class="agent-artifact-panel__notice" role="status">
          当前无法核验成果详情；下方仅显示这条对话保存的摘要和预览。
        </p>

        <section v-if="shownArtifact.summary" class="agent-artifact-panel__section">
          <h3>成果摘要</h3>
          <p class="agent-artifact-panel__summary">{{ shownArtifact.summary }}</p>
        </section>

        <section v-if="artifactFacts().length" class="agent-artifact-panel__section">
          <h3>已保存的结果信息</h3>
          <dl class="agent-artifact-panel__facts">
            <div v-for="row in artifactFacts()" :key="row.label">
              <dt>{{ row.label }}</dt>
              <dd>{{ row.value }}</dd>
            </div>
          </dl>
        </section>

        <section v-if="sourceLabel" class="agent-artifact-panel__section">
          <h3>关联来源</h3>
          <p class="agent-artifact-panel__summary">
            {{ sourceLabel }}<span v-if="content?.source?.status"> · {{ content.source.status === 'current' ? '当前' : content.source.status === 'expired' ? '已过期' : '不可用' }}</span>
          </p>
        </section>

        <section v-if="bodyHtml" class="agent-artifact-panel__section">
          <h3>成果正文</h3>
          <div class="agent-artifact-panel__markdown" v-html="bodyHtml" />
        </section>

        <section v-if="steps.length" class="agent-artifact-panel__section">
          <h3>行动步骤</h3>
          <ol class="agent-artifact-panel__steps">
            <li v-for="step in steps" :key="step.step_id">
              <span class="agent-artifact-panel__step-status" :class="{ 'is-complete': step.completed }" aria-hidden="true">
                <Icon :icon="step.completed ? 'lucide:check' : 'lucide:circle'" :width="14" />
              </span>
              <div>
                <strong>{{ step.title }}</strong>
                <p v-if="step.detail">{{ step.detail }}</p>
                <p v-if="step.evidence?.summary" class="agent-artifact-panel__evidence">
                  {{ step.evidence.summary }} · {{ step.evidence.verified ? '已核验' : '个人记录，未经核验' }}
                </p>
              </div>
            </li>
          </ol>
        </section>

        <p v-if="!detailLoading && !bodyHtml && !steps.length" class="agent-artifact-panel__boundary">
          详情接口没有提供更多正文；成果摘要与预览不会被当作原始资料全文。
        </p>
        <p v-if="shownArtifact.created_at" class="agent-artifact-panel__updated">
          创建于 {{ formattedDate(shownArtifact.created_at) }}
        </p>
      </div>

      <footer class="agent-artifact-panel__footer">仅显示当前账户可读取的成果信息；需要继续处理时，请回到对话中发送指令。</footer>
    </aside>
  </div>
</template>

<style scoped>
.agent-artifact-layer {
  position: relative;
  z-index: 4;
  flex: 0 0 auto;
  width: 640px;
  height: 100%;
  background: var(--color-surface);
}

.agent-artifact-layer__scrim { display: none; }

.agent-artifact-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-width: 0;
  border-left: 1px solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: -12px 0 28px rgba(24, 32, 42, .08);
}

.agent-artifact-panel__resize {
  position: absolute;
  z-index: 2;
  inset: 0 auto 0 -5px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 10px;
  cursor: col-resize;
  touch-action: none;
}

.agent-artifact-panel__resize span {
  width: 2px;
  height: 42px;
  border-radius: 999px;
  background: var(--color-border-strong, var(--color-border));
  transition: background-color 150ms ease, height 150ms ease;
}

.agent-artifact-panel__resize:hover span,
.agent-artifact-panel__resize:focus-visible span {
  height: 56px;
  background: var(--color-primary);
}

.agent-artifact-panel__resize:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }

.agent-artifact-panel__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 20px 16px;
  border-bottom: 1px solid var(--color-border);
}

.agent-artifact-panel__heading { display: flex; align-items: flex-start; gap: 12px; min-width: 0; }
.agent-artifact-panel__heading > :deep(svg) { flex: 0 0 auto; margin-top: 2px; color: var(--color-primary); }
.agent-artifact-panel__heading h2 { margin: 3px 0 0; font-size: 16px; line-height: 1.4; font-weight: 650; overflow-wrap: anywhere; }
.agent-artifact-panel__eyebrow { margin: 0; color: var(--color-text-muted); font-size: 11px; }
.agent-artifact-panel__header button { display: grid; flex: 0 0 auto; place-items: center; width: 34px; height: 34px; border: 1px solid var(--color-border); border-radius: 9px; background: var(--color-surface); color: var(--color-text-muted); cursor: pointer; }
.agent-artifact-panel__header button:hover { color: var(--color-text); background: var(--chat-rail-bg); }
.agent-artifact-panel__header button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }

.agent-artifact-panel__body { flex: 1; overflow: auto; padding: 18px 22px 24px; }
.agent-artifact-panel__notice { margin: 0 0 14px; padding: 10px 12px; border-radius: 9px; background: color-mix(in srgb, var(--color-primary) 7%, var(--color-surface)); color: var(--color-text-muted); font-size: 12px; line-height: 1.55; }
.agent-artifact-panel__section { margin: 0 0 24px; }
.agent-artifact-panel__section h3 { margin: 0 0 10px; font-size: 12px; color: var(--color-text-muted); letter-spacing: .02em; }
.agent-artifact-panel__summary { margin: 0; color: var(--color-text); font-size: 13px; line-height: 1.75; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-artifact-panel__facts { display: grid; gap: 1px; margin: 0; overflow: hidden; border: 1px solid var(--color-border); border-radius: 10px; background: var(--color-border); }
.agent-artifact-panel__facts > div { display: grid; grid-template-columns: minmax(100px, .7fr) minmax(0, 1.5fr); gap: 12px; padding: 10px 12px; background: var(--color-surface); }
.agent-artifact-panel__facts dt { color: var(--color-text-muted); font-size: 12px; }
.agent-artifact-panel__facts dd { margin: 0; color: var(--color-text); font-size: 12px; line-height: 1.55; overflow-wrap: anywhere; }
.agent-artifact-panel__markdown { color: var(--color-text); font-size: 13px; line-height: 1.75; overflow-wrap: anywhere; }
.agent-artifact-panel__markdown :deep(h1), .agent-artifact-panel__markdown :deep(h2), .agent-artifact-panel__markdown :deep(h3) { margin: 20px 0 8px; font-size: 15px; }
.agent-artifact-panel__markdown :deep(p) { margin: 0 0 10px; }
.agent-artifact-panel__markdown :deep(ul), .agent-artifact-panel__markdown :deep(ol) { padding-left: 22px; }
.agent-artifact-panel__steps { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.agent-artifact-panel__steps li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; }
.agent-artifact-panel__steps strong { font-size: 13px; }
.agent-artifact-panel__steps p { margin: 4px 0 0; color: var(--color-text-muted); font-size: 12px; line-height: 1.6; white-space: pre-wrap; overflow-wrap: anywhere; }
.agent-artifact-panel__step-status { color: var(--color-text-muted); }
.agent-artifact-panel__step-status.is-complete { color: var(--color-primary); }
.agent-artifact-panel__steps .agent-artifact-panel__evidence { color: var(--color-text-muted); }
.agent-artifact-panel__boundary { margin: 20px 0 0; padding-top: 15px; border-top: 1px solid var(--color-border); color: var(--color-text-muted); font-size: 11px; line-height: 1.6; }
.agent-artifact-panel__updated { margin: 16px 0 0; color: var(--color-text-muted); font-size: 11px; }
.agent-artifact-panel__footer { padding: 12px 20px; border-top: 1px solid var(--color-border); color: var(--color-text-muted); font-size: 11px; line-height: 1.5; }

@media (max-width: 1160px) {
  .agent-artifact-layer { position: absolute; inset: 0; z-index: 10; width: auto !important; background: transparent; }
  .agent-artifact-layer__scrim { position: absolute; inset: 0; display: block; width: 100%; height: 100%; border: 0; background: rgba(18, 25, 34, .26); cursor: pointer; }
  .agent-artifact-panel { position: absolute; inset: 0 0 0 auto; width: min(72vw, 680px) !important; max-width: calc(100vw - 48px); box-shadow: -12px 0 28px rgba(24, 32, 42, .18); }
  .agent-artifact-panel__resize { display: none; }
}

@media (max-width: 760px) {
  .agent-artifact-panel { inset: 0; width: 100% !important; max-width: none; border: 0; box-shadow: none; }
  .agent-artifact-panel__header { padding: 14px 15px; }
  .agent-artifact-panel__body { padding: 16px 16px 22px; }
  .agent-artifact-panel__footer { padding: 11px 16px; }
}

@media (prefers-reduced-motion: reduce) {
  .agent-artifact-panel__resize span { transition: none; }
}
</style>
