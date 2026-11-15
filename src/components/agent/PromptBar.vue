<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = withDefaults(defineProps<{
  modelValue?: string
  label?: string
  placeholder?: string
  busy?: boolean
  disabled?: boolean
  tall?: boolean
  variant?: 'rounded' | 'pill'
}>(), {
  modelValue: '',
  label: '对话输入',
  placeholder: '发消息…',
  busy: false,
  disabled: false,
  tall: false,
  variant: 'rounded',
})

const emit = defineEmits<{
  (event: 'update:modelValue', value: string): void
  (event: 'submit'): void
  (event: 'keydown', value: KeyboardEvent): void
  (event: 'composition-start', value: string): void
  (event: 'composition-end', value: string): void
  (event: 'paste-files', value: File[]): void
  (event: 'escape'): void
}>()

const textareaRef = ref<HTMLTextAreaElement>()
const surfaceRef = ref<HTMLElement>()
const composing = ref(false)
const contentExpanded = ref(false)
const wide = computed(() => props.tall || contentExpanded.value)

let resizeObserver: ResizeObserver | null = null

function resizeTextarea(): void {
  const element = textareaRef.value
  if (!element) return

  element.style.height = 'auto'
  const minHeight = props.tall ? 68 : 28
  const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight
  const maxHeight = Math.max(minHeight, Math.min(180, Math.floor(viewportHeight * 0.42)))
  const desiredHeight = Math.max(minHeight, Math.min(element.scrollHeight, maxHeight))
  element.style.height = `${desiredHeight}px`
  element.style.overflowY = element.scrollHeight > maxHeight ? 'auto' : 'hidden'
  contentExpanded.value = desiredHeight > 38
}

watch(() => [props.modelValue, props.tall] as const, resizeTextarea, { flush: 'post' })

onMounted(() => {
  resizeTextarea()
  if (typeof ResizeObserver !== 'undefined' && surfaceRef.value) {
    resizeObserver = new ResizeObserver(resizeTextarea)
    resizeObserver.observe(surfaceRef.value)
  }
})

onBeforeUnmount(() => resizeObserver?.disconnect())

function onInput(event: Event): void {
  const value = (event.target as HTMLTextAreaElement).value
  resizeTextarea()
  if (!composing.value) emit('update:modelValue', value)
}

function onCompositionStart(event: CompositionEvent): void {
  composing.value = true
  emit('composition-start', (event.target as HTMLTextAreaElement).value)
}

function onCompositionEnd(event: CompositionEvent): void {
  composing.value = false
  const value = (event.target as HTMLTextAreaElement).value
  emit('composition-end', value)
  resizeTextarea()
}

function onKeydown(event: KeyboardEvent): void {
  emit('keydown', event)
  if (event.defaultPrevented || event.isComposing || composing.value || event.keyCode === 229) return

  if (event.key === 'Escape') {
    emit('escape')
    return
  }

  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    emit('submit')
  }
}

function onPaste(event: ClipboardEvent): void {
  if (props.disabled) return
  const files = Array.from(event.clipboardData?.files || [])
  if (!files.length) return
  event.preventDefault()
  emit('paste-files', files)
}

function focus(): void {
  textareaRef.value?.focus()
}

function focusAtEnd(): void {
  const element = textareaRef.value
  if (!element) return
  element.focus()
  const end = element.value.length
  element.setSelectionRange(end, end)
}

function focusAt(position: number): void {
  const element = textareaRef.value
  if (!element) return
  element.focus()
  const caret = Math.max(0, Math.min(element.value.length, position))
  element.setSelectionRange(caret, caret)
}

function getText(): string {
  return textareaRef.value?.value ?? props.modelValue
}

function getSelection(): { start: number; end: number } | null {
  const element = textareaRef.value
  return element ? { start: element.selectionStart, end: element.selectionEnd } : null
}

function isComposing(): boolean {
  return composing.value
}

defineExpose({ focus, focusAtEnd, focusAt, getText, getSelection, isComposing })
</script>

<template>
  <section
    class="prompt-bar"
    :class="[
      `prompt-bar--${variant}`,
      { 'prompt-bar--tall': tall, 'prompt-bar--wide': wide, 'prompt-bar--disabled': disabled },
    ]"
    :aria-label="label"
  >
    <div v-if="$slots.queue" class="prompt-bar__queue">
      <slot name="queue" />
    </div>

    <div v-if="$slots.context" class="prompt-bar__context">
      <slot name="context" />
    </div>

    <div v-if="$slots.above" class="prompt-bar__above">
      <slot name="above" />
    </div>

    <div
      ref="surfaceRef"
      class="prompt-bar__surface"
      :class="{ 'prompt-bar__surface--disabled': disabled }"
      :aria-busy="busy || undefined"
    >
      <div v-if="$slots.status" class="prompt-bar__status">
        <slot name="status" />
      </div>

      <div v-if="$slots.attachments" class="prompt-bar__attachments">
        <slot name="attachments" />
      </div>

      <div class="prompt-bar__grid" :class="{ 'prompt-bar__grid--wide': wide }">
        <div class="prompt-bar__leading">
          <slot name="leading" />
        </div>

        <div class="prompt-bar__editor">
          <textarea
            ref="textareaRef"
            class="prompt-bar__textarea"
            :value="modelValue"
            :placeholder="placeholder"
            :aria-label="label"
            :disabled="disabled"
            :aria-busy="busy || undefined"
            autocomplete="off"
            rows="1"
            @input="onInput"
            @keydown="onKeydown"
            @compositionstart="onCompositionStart"
            @compositionend="onCompositionEnd"
            @paste="onPaste"
          />
        </div>

        <div class="prompt-bar__voice">
          <slot name="voice" />
        </div>

        <div class="prompt-bar__actions">
          <slot name="actions" />
        </div>
      </div>
    </div>

    <div v-if="$slots.hint" class="prompt-bar__hint">
      <slot name="hint" />
    </div>

    <slot name="mentions" />
    <slot name="menus" />
  </section>
</template>

<style scoped>
.prompt-bar {
  position: relative;
  z-index: 1;
  display: flex;
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  flex-direction: column;
}

.prompt-bar__surface {
  position: relative;
  isolation: isolate;
  display: flex;
  width: min(100%, 720px);
  min-width: 0;
  box-sizing: border-box;
  flex-direction: column;
  gap: 2px;
  margin-inline: auto;
  padding: 6px;
  border: 1px solid color-mix(in srgb, var(--color-border, #ded8ce) 88%, #8f877c 12%);
  border-radius: 14px;
  background: var(--color-surface, #fffdf8);
  box-shadow: 0 2px 10px rgb(43 36 29 / 5%), 0 1px 2px rgb(43 36 29 / 4%);
  transition: border-color 150ms ease, border-radius 180ms ease, box-shadow 150ms ease;
}

.prompt-bar__surface:focus-within {
  border-color: color-mix(in srgb, var(--color-primary, #bb664b) 28%, var(--color-border, #ded8ce));
  box-shadow: 0 3px 12px rgb(43 36 29 / 6%), 0 0 0 2px color-mix(in srgb, var(--color-primary, #bb664b) 4%, transparent);
}

.prompt-bar__surface--disabled { opacity: .85; }
.prompt-bar--pill:not(.prompt-bar--wide) .prompt-bar__surface { border-radius: 999px; }
.prompt-bar--pill.prompt-bar--wide .prompt-bar__surface { border-radius: 24px; }
.prompt-bar--disabled .prompt-bar__surface { cursor: not-allowed; }

.prompt-bar__status,
.prompt-bar__attachments,
.prompt-bar__editor,
.prompt-bar__leading,
.prompt-bar__voice,
.prompt-bar__actions { min-width: 0; }

.prompt-bar__grid {
  display: grid;
  min-width: 0;
  grid-template-columns: auto minmax(0, 1fr) auto auto;
  align-items: end;
  gap: 4px;
  transition: grid-template-columns 220ms cubic-bezier(.22, 1, .36, 1);
}

.prompt-bar__leading,
.prompt-bar__voice,
.prompt-bar__actions {
  display: flex;
  min-height: 32px;
  align-items: center;
}

.prompt-bar__leading { grid-column: 1; grid-row: 1; }
.prompt-bar__editor { grid-column: 2; grid-row: 1; }
.prompt-bar__voice { grid-column: 3; grid-row: 1; }
.prompt-bar__actions { grid-column: 4; grid-row: 1; }

.prompt-bar__grid--wide {
  grid-template-columns: minmax(0, 1fr) auto auto;
  gap: 4px 8px;
  padding-top: 2px;
}

.prompt-bar__grid--wide .prompt-bar__editor { grid-column: 1 / -1; grid-row: 1; }
.prompt-bar__grid--wide .prompt-bar__leading { grid-column: 1; grid-row: 2; }
.prompt-bar__grid--wide .prompt-bar__voice { grid-column: 2; grid-row: 2; }
.prompt-bar__grid--wide .prompt-bar__actions { grid-column: 3; grid-row: 2; }

.prompt-bar__textarea {
  display: block;
  width: 100%;
  min-width: 0;
  min-height: 28px;
  max-height: min(180px, 42dvh);
  box-sizing: border-box;
  resize: none;
  overflow-x: hidden;
  overflow-y: hidden;
  padding: 5px 4px;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--color-text, #34312c);
  font: inherit;
  font-size: 13px;
  line-height: 18px;
  overflow-wrap: anywhere;
}

.prompt-bar__textarea::placeholder { color: var(--color-text-muted, #89837b); opacity: .9; }
.prompt-bar__textarea:disabled { cursor: not-allowed; }
.prompt-bar--tall .prompt-bar__textarea { min-height: 68px; padding: 9px 8px; font-size: 14px; line-height: 20px; }
.prompt-bar__hint { min-width: 0; }

@media (max-width: 640px) {
  .prompt-bar__surface { border-radius: 13px; padding: 5px; }
  .prompt-bar--pill:not(.prompt-bar--wide) .prompt-bar__surface { border-radius: 20px; }
  .prompt-bar--pill.prompt-bar--wide .prompt-bar__surface { border-radius: 18px; }
  .prompt-bar__grid { gap: 3px; }
  .prompt-bar__grid--wide { gap: 3px 5px; }
}

@media (prefers-reduced-motion: reduce) {
  .prompt-bar__surface,
  .prompt-bar__grid { transition: none; }
}
</style>
