<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'

const props = defineProps<{ text: string }>()

type SpeechOwner = { token: symbol; utterance: SpeechSynthesisUtterance; reset: () => void }
let activeSpeech: SpeechOwner | null = null

const owner = Symbol('message-actions-speech')
const copied = ref(false)
const copyFailed = ref(false)
const speechAvailable = ref(false)
const speaking = ref(false)
const announcement = ref('')
const hasText = computed(() => !!props.text.trim())

function cleanForSpeech(value: string): string {
  return value
    .replace(/```[\s\S]*?```/gu, '代码块。')
    .replace(/!\[([^\]]*)\]\([^)]*\)/gu, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/gu, '$1')
    .replace(/`([^`]+)`/gu, '$1')
    .replace(/[*_~>#]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

function resetSpeech(): void {
  speaking.value = false
}

function stopSpeech(): void {
  if (activeSpeech?.token !== owner) return
  const current = activeSpeech
  activeSpeech = null
  window.speechSynthesis.cancel()
  current.reset()
}

async function copyReply(): Promise<void> {
  copied.value = false
  copyFailed.value = false
  try {
    const clipboard = navigator.clipboard
    if (!clipboard?.writeText) throw new Error('clipboard unavailable')
    await clipboard.writeText(props.text)
    copied.value = true
    announcement.value = '已复制回复'
  } catch {
    copyFailed.value = true
    announcement.value = '复制未成功；请检查浏览器剪贴板权限'
  }
}

function toggleSpeech(): void {
  if (!speechAvailable.value || !hasText.value) return
  if (speaking.value) {
    stopSpeech()
    announcement.value = '已停止朗读'
    return
  }

  if (activeSpeech) {
    const previous = activeSpeech
    activeSpeech = null
    window.speechSynthesis.cancel()
    previous.reset()
  }

  const utterance = new SpeechSynthesisUtterance(cleanForSpeech(props.text))
  if (!utterance.text.trim()) return
  utterance.lang = document.documentElement.lang || 'zh-CN'
  const finish = (message: string) => {
    if (activeSpeech?.utterance !== utterance) return
    activeSpeech = null
    speaking.value = false
    announcement.value = message
  }
  utterance.onend = () => finish('朗读完成')
  utterance.onerror = (event) => {
    if (event.error === 'canceled' || event.error === 'interrupted') finish('已停止朗读')
    else finish('朗读未能完成')
  }
  activeSpeech = { token: owner, utterance, reset: resetSpeech }
  speaking.value = true
  announcement.value = '正在朗读回复'
  window.speechSynthesis.speak(utterance)
}

onMounted(() => {
  speechAvailable.value = typeof window !== 'undefined'
    && 'speechSynthesis' in window
    && typeof SpeechSynthesisUtterance === 'function'
})

watch(() => props.text, () => {
  if (speaking.value) stopSpeech()
  copied.value = false
  copyFailed.value = false
})

onBeforeUnmount(() => {
  if (typeof window !== 'undefined' && activeSpeech?.token === owner) stopSpeech()
})
</script>

<template>
  <div v-if="hasText" class="message-actions" role="group" aria-label="回复操作">
    <span class="message-actions__item" :class="{ 'message-actions__item--success': copied, 'message-actions__item--error': copyFailed }">
      <button
        type="button"
        class="message-actions__button"
        :class="{ 'message-actions__button--success': copied, 'message-actions__button--error': copyFailed }"
        :aria-label="copied ? '已复制回复' : copyFailed ? '复制未成功' : '复制回复'"
        :title="copied ? '已复制' : copyFailed ? '复制未成功' : '复制回复'"
        @click="copyReply"
      >
        <Transition name="message-actions-icon" mode="out-in">
          <Icon :key="copyFailed ? 'error' : copied ? 'copied' : 'copy'" :icon="copyFailed ? 'lucide:circle-alert' : copied ? 'lucide:check' : 'lucide:copy'" :width="15" />
        </Transition>
      </button>
      <span class="message-actions__tooltip" aria-hidden="true">{{ copied ? '已复制' : copyFailed ? '复制未成功' : '复制回复' }}</span>
    </span>
    <span class="message-actions__item" :class="{ 'message-actions__item--active': speaking, 'message-actions__item--disabled': !speechAvailable }">
      <button
        type="button"
        class="message-actions__button"
        :class="{ 'message-actions__button--active': speaking }"
        :aria-label="speechAvailable ? (speaking ? '停止朗读' : '朗读回复') : '当前浏览器不支持朗读'"
        :aria-pressed="speaking"
        :title="speechAvailable ? (speaking ? '停止朗读' : '朗读回复') : '当前浏览器不支持朗读'"
        :disabled="!speechAvailable"
        @click="toggleSpeech"
      >
        <Transition name="message-actions-icon" mode="out-in">
          <span v-if="speaking" key="speaking" class="message-actions__equalizer" aria-hidden="true"><i /><i /><i /></span>
          <Icon v-else key="idle" icon="lucide:volume-1" :width="15" />
        </Transition>
      </button>
      <span class="message-actions__tooltip" aria-hidden="true">{{ speechAvailable ? (speaking ? '停止朗读' : '朗读回复') : '当前浏览器不支持朗读' }}</span>
    </span>
    <span class="sr-only" role="status" aria-live="polite" aria-atomic="true">{{ announcement }}</span>
  </div>
</template>

<style scoped>
.message-actions {
  display: flex;
  align-items: center;
  gap: 4px;
  width: fit-content;
  max-width: 100%;
  margin-top: 8px;
  color: var(--color-text-muted, #89837b);
  transition: opacity 180ms ease;
}
.message-actions__item { position: relative; display: grid; place-items: center; }
.message-actions__button {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease, transform 150ms ease;
  touch-action: manipulation;
}
.message-actions__button:hover:not(:disabled) {
  background: var(--chat-rail-bg, #f5f4f1);
  color: var(--color-text, #34312c);
}
.message-actions__button:active:not(:disabled) { transform: scale(.94); }
.message-actions__button:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: 2px; }
.message-actions__button:disabled { opacity: .45; cursor: not-allowed; }
.message-actions__button--success { color: var(--color-success, #4e8062); }
.message-actions__button--error { color: var(--color-danger, #ad4f43); }
.message-actions__button--active { color: var(--color-primary, #bb664b); background: color-mix(in srgb, var(--color-primary, #bb664b) 9%, transparent); }
.message-actions__tooltip {
  position: absolute;
  z-index: 4;
  bottom: calc(100% + 6px);
  left: 50%;
  max-width: min(220px, 70vw);
  padding: 5px 8px;
  border: 1px solid color-mix(in srgb, var(--color-border, #ded8ce) 80%, transparent);
  border-radius: 7px;
  background: var(--color-text, #34312c);
  color: var(--color-surface, #fffdf8);
  font-size: 10.5px;
  line-height: 1.35;
  text-align: center;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translate(-50%, 3px) scale(.98);
  transition: opacity 140ms ease, transform 200ms cubic-bezier(.22, 1, .36, 1);
}
.message-actions__item:hover .message-actions__tooltip,
.message-actions__item:focus-within .message-actions__tooltip { opacity: 1; transform: translate(-50%, 0) scale(1); transition-delay: 0ms; }
.message-actions__item--error .message-actions__tooltip { background: var(--color-danger, #ad4f43); }
.message-actions__item--disabled .message-actions__button { cursor: not-allowed; }
.message-actions__equalizer { display: inline-flex; width: 14px; height: 14px; align-items: center; justify-content: center; gap: 2px; }
.message-actions__equalizer i { width: 2px; height: 5px; border-radius: 2px; background: currentColor; animation: message-actions-eq 780ms ease-in-out infinite; }
.message-actions__equalizer i:nth-child(2) { height: 10px; animation-delay: 130ms; }
.message-actions__equalizer i:nth-child(3) { height: 7px; animation-delay: 260ms; }
.message-actions-icon-enter-active,
.message-actions-icon-leave-active { transition: opacity 100ms ease, transform 120ms ease; }
.message-actions-icon-enter-from { opacity: 0; transform: scale(.72); }
.message-actions-icon-leave-to { opacity: 0; transform: scale(1.12); }
@keyframes message-actions-eq { 0%, 100% { transform: scaleY(.45); } 50% { transform: scaleY(1); } }
@media (hover: hover) {
  .message-actions { opacity: .58; }
  .message-actions:hover,
  .message-actions:focus-within { opacity: 1; }
  .message-actions__item:hover .message-actions__tooltip { transition-delay: 380ms; }
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
@media (prefers-reduced-motion: reduce) {
  .message-actions__button,
  .message-actions,
  .message-actions__tooltip,
  .message-actions-icon-enter-active,
  .message-actions-icon-leave-active { transition: none; }
  .message-actions__button:active:not(:disabled) { transform: none; }
  .message-actions__equalizer i { animation: none; transform: none; }
}
</style>
