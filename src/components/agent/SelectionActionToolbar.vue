<script setup lang="ts">
import { Icon } from '@iconify/vue'

defineProps<{
  left: number
  top: number
  selectedText: string
}>()

const emit = defineEmits<{
  action: [instruction: string]
  dismiss: []
}>()

const actions = [
  { label: '询问', icon: 'lucide:message-square-text', instruction: '请围绕我从你上一条回答中选中的内容继续回答。' },
  { label: '解释', icon: 'lucide:lightbulb', instruction: '请解释我从你上一条回答中选中的内容。' },
  { label: '改进建议', icon: 'lucide:sparkles', instruction: '请为我选中的内容提出可审阅的改进建议，不要直接修改之前的回答。' },
  { label: '精简建议', icon: 'lucide:scissors', instruction: '请把我选中的内容整理为更简洁的版本供我审阅，不要改写已保存的回答。' },
]
</script>

<template>
  <Teleport to="body">
    <div
      class="selection-action-toolbar"
      role="toolbar"
      aria-label="处理已选回答文字"
      :style="{ left: `${left}px`, top: `${top}px` }"
      @keydown.esc="emit('dismiss')"
    >
      <span class="selection-action-toolbar__count" aria-live="polite">
        已选 {{ Array.from(selectedText).length }} 字
      </span>
      <button
        v-for="item in actions"
        :key="item.label"
        type="button"
        :aria-label="`${item.label}所选回答`"
        @click="emit('action', item.instruction)"
      >
        <Icon :icon="item.icon" :width="14" aria-hidden="true" />
        <span>{{ item.label }}</span>
      </button>
      <button type="button" class="selection-action-toolbar__close" aria-label="关闭选区操作" @click="emit('dismiss')">
        <Icon icon="lucide:x" :width="14" aria-hidden="true" />
      </button>
    </div>
  </Teleport>
</template>

<style scoped>
.selection-action-toolbar {
  position: fixed;
  z-index: 1200;
  display: flex;
  align-items: center;
  gap: 3px;
  overflow-x: auto;
  max-width: calc(100vw - 24px);
  padding: 5px;
  border: 1px solid var(--color-border-strong, var(--color-border));
  border-radius: 999px;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-lg, 0 8px 28px rgba(24, 32, 42, .18));
  transform: translateX(-50%);
  animation: selection-toolbar-enter 150ms ease-out both;
  scrollbar-width: none;
}

.selection-action-toolbar::-webkit-scrollbar { display: none; }

.selection-action-toolbar__count {
  flex: 0 0 auto;
  padding: 0 7px;
  color: var(--color-text-muted);
  font-size: 11px;
  white-space: nowrap;
}

.selection-action-toolbar button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  min-height: 30px;
  padding: 0 9px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 11px;
  white-space: nowrap;
  cursor: pointer;
}

.selection-action-toolbar button:hover,
.selection-action-toolbar button:focus-visible {
  outline: none;
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface));
}

.selection-action-toolbar button:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-primary);
}

.selection-action-toolbar .selection-action-toolbar__close {
  width: 30px;
  padding: 0;
  color: var(--color-text-muted);
}

@keyframes selection-toolbar-enter {
  from { opacity: 0; transform: translate(-50%, -4px) scale(.98); }
  to { opacity: 1; transform: translate(-50%, 0) scale(1); }
}

@media (max-width: 520px) {
  .selection-action-toolbar {
    gap: 1px;
    padding: 4px;
  }

  .selection-action-toolbar__count {
    padding: 0 5px;
  }

  .selection-action-toolbar button {
    min-height: 32px;
    padding: 0 7px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .selection-action-toolbar { animation: none; }
}
</style>
