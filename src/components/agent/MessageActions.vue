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
    <button
      type="button"
      class="message-actions__button"
      :class="{ 'message-actions__button--success': copied, 'message-actions__button--error': copyFailed }"
      :aria-label="copied ? '已复制回复' : copyFailed ? '复制未成功' : '复制回复'"
      :title="copied ? '已复制' : copyFailed ? '复制未成功' : '复制回复'"
      @click="copyReply"
    >
      <Icon :icon="copyFailed ? 'lucide:circle-alert' : copied ? 'lucide:check' : 'lucide:copy'" :width="15" />
    </button>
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
      <Icon :icon="speaking ? 'lucide:volume-2' : 'lucide:volume-1'" :width="15" />
    </button>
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
}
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
  .message-actions__button { transition: none; }
  .message-actions__button:active:not(:disabled) { transform: none; }
}
</style>
