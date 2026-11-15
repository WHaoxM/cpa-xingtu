<script setup lang="ts">
withDefaults(defineProps<{
  label?: string
  busy?: boolean
  disabled?: boolean
  tall?: boolean
  variant?: 'rounded' | 'pill'
}>(), {
  label: '对话输入',
  busy: false,
  disabled: false,
  tall: false,
  variant: 'rounded',
})
</script>

<template>
  <section
    class="prompt-bar"
    :class="[
      `prompt-bar--${variant}`,
      { 'prompt-bar--tall': tall, 'prompt-bar--disabled': disabled },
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

      <div class="prompt-bar__input">
        <slot name="input">
          <slot />
        </slot>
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
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--color-border, #ded8ce) 88%, #8f877c 12%);
  border-radius: 14px;
  background: var(--color-surface, #fffdf8);
  box-shadow: 0 2px 10px rgb(43 36 29 / 5%), 0 1px 2px rgb(43 36 29 / 4%);
  transition: border-color 150ms ease, border-radius 150ms ease, box-shadow 150ms ease;
}

.prompt-bar--pill .prompt-bar__surface { border-radius: 24px; }
.prompt-bar__surface:focus-within {
  border-color: color-mix(in srgb, var(--color-primary, #bb664b) 28%, var(--color-border, #ded8ce));
  box-shadow: 0 3px 12px rgb(43 36 29 / 6%), 0 0 0 2px color-mix(in srgb, var(--color-primary, #bb664b) 4%, transparent);
}
.prompt-bar__surface--disabled { opacity: .85; }

.prompt-bar__status:empty,
.prompt-bar__attachments:empty { display: none; }
.prompt-bar__input { min-width: 0; }
.prompt-bar__hint { min-width: 0; }

/* XSender remains the real editor and submission controller; PromptBar owns
   the reference layout around it rather than replacing it with a demo textarea. */
.prompt-bar :deep(.elx-x-sender),
.prompt-bar :deep(.elx-x-sender:focus-within) {
  border: 0;
  border-radius: inherit;
  background: transparent;
  box-shadow: none;
}
.prompt-bar :deep(.elx-x-sender::after) { border: 0; }
.prompt-bar :deep(.elx-x-sender__content) { padding: 2px 4px 5px; }
.prompt-bar :deep(.elx-x-sender__chat-room) { min-height: 44px; }
.prompt-bar :deep(.chat-rich-text) {
  max-height: 140px;
  min-height: 44px;
  padding: 8px 6px;
  font-size: 14px;
  line-height: 1.5;
}
.prompt-bar :deep(.chat-placeholder-wrap) { padding: 8px 6px; font-weight: 400; }
.prompt-bar :deep(.elx-x-sender__updown-action-list) { min-height: 34px; align-items: center; }
.prompt-bar :deep(.elx-x-sender__prefix) { padding-left: 0; }
.prompt-bar :deep(.elx-x-sender__action-list) { height: auto; }
.prompt-bar--tall :deep(.elx-x-sender__chat-room) { min-height: 72px; }
.prompt-bar--tall :deep(.chat-rich-text) { min-height: 72px; padding: 10px 8px; }
.prompt-bar--tall .prompt-bar__surface { gap: 7px; padding: 10px; }

@media (max-width: 640px) {
  .prompt-bar__surface { border-radius: 13px; padding: 5px; }
  .prompt-bar--pill .prompt-bar__surface { border-radius: 20px; }
}

@media (prefers-reduced-motion: reduce) {
  .prompt-bar__surface { transition: none; }
}
</style>
