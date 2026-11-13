<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { Conversations } from 'vue-element-plus-x'
import AgentMark from '@/components/agent/AgentMark.vue'

export type WorkbenchConversation = {
  id: string
  sessionId: string
  label: string
  updatedAt?: string | number
  disabled?: boolean
}

const props = withDefaults(defineProps<{
  items: WorkbenchConversation[]
  activeSessionId?: string
  sessionListError?: string
  busy?: boolean
  switching?: boolean
  view?: 'chat' | 'experts'
}>(), {
  activeSessionId: '',
  sessionListError: '',
  busy: false,
  switching: false,
  view: 'chat',
})

const emit = defineEmits<{
  (event: 'home'): void
  (event: 'new-chat'): void
  (event: 'select', item: { sessionId?: string }): void
  (event: 'delete', item: { sessionId?: string }): void
  (event: 'navigate', view: 'chat' | 'experts'): void
  (event: 'retry'): void
}>()

const collapsed = ref(false)
const searchOpen = ref(false)
const query = ref('')
const searchInput = ref<HTMLInputElement | null>(null)
const visibleItems = computed(() => {
  const needle = query.value.trim().toLocaleLowerCase()
  return props.items.filter(item => !needle || item.label.toLocaleLowerCase().includes(needle))
})

watch(searchOpen, async isOpen => {
  if (isOpen && !collapsed.value) {
    await nextTick()
    searchInput.value?.focus()
  }
})

function toggleSearch(): void {
  if (collapsed.value) {
    collapsed.value = false
    searchOpen.value = true
    return
  }
  searchOpen.value = !searchOpen.value
  if (!searchOpen.value) query.value = ''
}

function collapse(): void {
  collapsed.value = true
  searchOpen.value = false
  query.value = ''
}

function expand(): void {
  collapsed.value = false
}

function startNewChat(): void {
  searchOpen.value = false
  query.value = ''
  emit('new-chat')
}
</script>

<template>
  <aside
    class="workbench-sidebar ai-rail"
    :class="{ 'workbench-sidebar--collapsed': collapsed }"
    :data-sidebar-collapsed="collapsed"
    aria-label="工作台导航"
    :style="{ width: collapsed ? '52px' : '224px' }"
  >
    <div class="workbench-sidebar__inner">
      <div class="workbench-sidebar__brand-row">
        <button type="button" class="workbench-sidebar__brand" aria-label="返回职导星图首页" @click="emit('home')">
          <AgentMark :size="21" />
          <span class="workbench-sidebar__copy workbench-sidebar__brand-copy">
            <strong>职导星图</strong>
            <small>Agent 工作台</small>
          </span>
        </button>
        <button
          v-if="!collapsed"
          type="button"
          class="workbench-sidebar__icon-button workbench-sidebar__collapse"
          aria-label="收起侧栏"
          title="收起侧栏"
          @click="collapse"
        >
          <Icon icon="lucide:panel-left-close" :width="17" />
        </button>
        <button
          v-else
          type="button"
          class="workbench-sidebar__icon-button workbench-sidebar__expand"
          aria-label="展开侧栏"
          title="展开侧栏"
          @click="expand"
        >
          <Icon icon="lucide:panel-left-open" :width="17" />
        </button>
      </div>

      <nav class="workbench-sidebar__primary" aria-label="主要导航">
        <button
          type="button"
          class="workbench-sidebar__row"
          :disabled="busy || switching"
          title="新对话"
          @click="startNewChat"
        >
          <span class="workbench-sidebar__glyph"><Icon icon="lucide:square-pen" :width="18" /></span>
          <span class="workbench-sidebar__copy">新对话</span>
        </button>
        <button
          type="button"
          class="workbench-sidebar__row"
          :class="{ 'is-active': view === 'chat' }"
          :aria-current="view === 'chat' ? 'page' : undefined"
          title="对话"
          @click="emit('navigate', 'chat')"
        >
          <span class="workbench-sidebar__glyph"><Icon icon="lucide:message-square" :width="18" /></span>
          <span class="workbench-sidebar__copy">对话</span>
        </button>
        <button
          type="button"
          class="workbench-sidebar__row"
          :class="{ 'is-active': view === 'experts' }"
          :aria-current="view === 'experts' ? 'page' : undefined"
          title="可用能力"
          @click="emit('navigate', 'experts')"
        >
          <span class="workbench-sidebar__glyph"><Icon icon="lucide:users-round" :width="18" /></span>
          <span class="workbench-sidebar__copy">可用能力</span>
        </button>
      </nav>

      <section class="workbench-sidebar__history" aria-label="历史对话">
        <div class="workbench-sidebar__section-top">
          <div class="workbench-sidebar__section-head">
            <span class="workbench-sidebar__copy workbench-sidebar__section-title">最近对话</span>
            <button
              v-if="!collapsed"
              type="button"
              class="workbench-sidebar__icon-button workbench-sidebar__search-trigger"
              :class="{ 'is-hidden': searchOpen }"
              aria-label="搜索会话"
              :aria-expanded="searchOpen"
              title="搜索会话"
              @click="toggleSearch"
            >
              <Icon icon="lucide:search" :width="16" />
            </button>
          </div>
          <div
            v-if="!collapsed"
            class="workbench-sidebar__search"
            :class="{ 'is-open': searchOpen }"
            :aria-hidden="!searchOpen"
          >
            <Icon icon="lucide:search" :width="15" aria-hidden="true" />
            <input
              ref="searchInput"
              v-model="query"
              type="search"
              aria-label="搜索历史会话"
              placeholder="搜索会话"
              :tabindex="searchOpen ? 0 : -1"
              @keydown.esc="searchOpen = false; query = ''"
            >
            <button
              v-if="query"
              type="button"
              aria-label="清空会话搜索"
              @click="query = ''; searchInput?.focus()"
            >
              <Icon icon="lucide:x" :width="14" />
            </button>
          </div>
        </div>

        <p v-if="sessionListError && !collapsed" class="workbench-sidebar__error" role="alert">
          {{ sessionListError }}
          <button type="button" @click="emit('retry')">重试读取</button>
        </p>
        <div class="workbench-sidebar__list">
          <Conversations
            v-if="visibleItems.length && !collapsed"
            class="workbench-sidebar__conversations"
            :items="visibleItems"
            :active="activeSessionId || undefined"
            row-key="sessionId"
            label-key="label"
            :style="{ width: '100%', height: '100%', backgroundColor: 'transparent', boxShadow: 'none', padding: '0' }"
            :items-style="{ margin: '0 4px', padding: '7px 10px' }"
            :items-hover-style="{ backgroundColor: 'var(--chat-rail-bg)' }"
            :items-active-style="{ backgroundColor: 'var(--chat-rail-bg)' }"
            :menu="[{ key: 'delete', label: '删除会话', command: 'delete', disabled: busy || switching }]"
            show-built-in-menu
            :show-tooltip="true"
            @change="item => emit('select', item)"
            @menu-command="(_command, item) => emit('delete', item)"
          >
            <template #label="{ item }">
              <span class="workbench-sidebar__conversation-title">{{ item.label }}</span>
            </template>
          </Conversations>
          <button
            v-else-if="collapsed"
            v-for="item in items"
            :key="item.sessionId"
            type="button"
            class="workbench-sidebar__collapsed-conversation"
            :class="{ 'is-active': item.sessionId === activeSessionId }"
            :title="item.label"
            :aria-label="`打开对话：${item.label}`"
            :disabled="item.disabled"
            @click="emit('select', item)"
          ><span aria-hidden="true">{{ item.label.slice(0, 1) }}</span></button>
          <p v-else-if="query && !visibleItems.length" class="workbench-sidebar__empty">没有匹配的会话</p>
          <p v-else-if="!items.length && !sessionListError" class="workbench-sidebar__empty">暂无历史会话</p>
        </div>
      </section>
    </div>
  </aside>
</template>

<style scoped>
.workbench-sidebar {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  border-right: 1px solid var(--color-border, rgba(0, 0, 0, .08));
  background: var(--chat-rail-bg, #f8f7f5);
  transition: width 280ms cubic-bezier(.16, 1, .3, 1);
}
.workbench-sidebar__inner { display: flex; width: 224px; min-height: 0; flex: 0 0 224px; flex-direction: column; }
.workbench-sidebar__brand-row { position: relative; display: flex; align-items: center; height: 48px; flex: 0 0 48px; margin: 5px 8px 9px; }
.workbench-sidebar__brand { position: absolute; left: 0; top: 4px; display: flex; align-items: center; gap: 8px; width: 164px; height: 34px; padding: 0 8px; border: 0; border-radius: 8px; background: transparent; color: var(--color-text); text-align: left; cursor: pointer; }
.workbench-sidebar__brand:hover, .workbench-sidebar__icon-button:hover { background: color-mix(in srgb, var(--color-text) 6%, transparent); }
.workbench-sidebar__brand > :first-child { flex: 0 0 21px; }
.workbench-sidebar__brand-copy { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 1px; }
.workbench-sidebar__brand-copy strong { overflow: hidden; color: var(--color-text, #34312c); font-size: 13px; font-weight: 650; text-overflow: ellipsis; white-space: nowrap; }
.workbench-sidebar__brand-copy small { color: var(--color-text-muted, #89837b); font-size: 10px; white-space: nowrap; }
.workbench-sidebar__icon-button { position: absolute; top: 3px; right: 0; display: grid; width: 32px; height: 32px; place-items: center; border: 0; border-radius: 8px; background: transparent; color: var(--color-text-muted, #89837b); cursor: pointer; transition: opacity 180ms ease, background-color 150ms ease, color 150ms ease; }
.workbench-sidebar__collapse { opacity: .85; }
.workbench-sidebar__expand { left: 0; right: auto; }
.workbench-sidebar__primary { display: flex; flex-direction: column; gap: 1px; padding: 0 0 10px; }
.workbench-sidebar__row { position: relative; z-index: 1; display: flex; align-items: center; height: 34px; margin: 0 8px; padding: 0 9px; gap: 8px; border: 0; border-radius: 8px; background: transparent; color: var(--color-text-muted, #706b64); text-align: left; font: inherit; font-size: 13px; cursor: pointer; transition: width 150ms ease, background-color 150ms ease, color 150ms ease, transform 150ms ease; }
.workbench-sidebar__row:hover, .workbench-sidebar__row.is-active { background: color-mix(in srgb, var(--color-text) 6%, transparent); color: var(--color-text, #34312c); }
.workbench-sidebar__row:active { transform: scale(.985); }
.workbench-sidebar__row:disabled { cursor: not-allowed; opacity: .5; }
.workbench-sidebar__glyph { display: grid; width: 20px; height: 20px; flex: 0 0 20px; place-items: center; }
.workbench-sidebar__copy { overflow: hidden; opacity: 1; transform: translateX(0); text-overflow: ellipsis; white-space: nowrap; transition: opacity 180ms ease, transform 180ms ease; }
.workbench-sidebar__history { display: flex; min-height: 0; flex: 1; flex-direction: column; margin-top: 3px; padding: 0 0 10px; }
.workbench-sidebar__section-top { position: relative; height: 33px; flex: 0 0 33px; margin: 0 8px 2px; }
.workbench-sidebar__section-head { position: absolute; inset: 0; display: flex; align-items: center; padding: 0 9px; color: var(--color-text-muted, #89837b); font-size: 12px; font-weight: 550; }
.workbench-sidebar__section-title { padding-right: 34px; }
.workbench-sidebar__search-trigger { top: 0; right: 0; width: 30px; height: 30px; }
.workbench-sidebar__search-trigger.is-hidden { pointer-events: none; opacity: 0; }
.workbench-sidebar__search { position: absolute; z-index: 2; top: 0; right: 0; display: flex; width: 28px; height: 30px; align-items: center; gap: 6px; overflow: hidden; border-radius: 8px; background: color-mix(in srgb, var(--color-surface, #fff) 86%, transparent); color: var(--color-text-muted, #89837b); opacity: 0; pointer-events: none; transition: width 180ms cubic-bezier(.16, 1, .3, 1), opacity 180ms ease; }
.workbench-sidebar__search.is-open { width: 100%; opacity: 1; pointer-events: auto; }
.workbench-sidebar__search > svg { flex: 0 0 auto; margin-left: 9px; }
.workbench-sidebar__search input { width: 100%; min-width: 0; flex: 1; border: 0; outline: 0; background: transparent; color: var(--color-text, #34312c); font: inherit; font-size: 12.5px; }
.workbench-sidebar__search input::placeholder { color: var(--color-text-muted, #89837b); }
.workbench-sidebar__search > button { display: grid; width: 28px; height: 28px; flex: 0 0 auto; place-items: center; border: 0; border-radius: 7px; background: transparent; color: inherit; cursor: pointer; }
.workbench-sidebar__list { min-height: 0; flex: 1; overflow: auto; padding: 0 2px; }
.workbench-sidebar__conversations { width: 100%; min-height: 0; box-shadow: none; }
.workbench-sidebar__conversations :deep(.elx-conversations-item) { width: calc(100% - 8px); box-sizing: border-box; margin-left: 4px; }
.workbench-sidebar__conversations :deep(.elx-conversations-item__content) { height: auto; min-height: 30px; }
.workbench-sidebar__conversations :deep(.elx-conversations-item__label-container) { min-width: 0; }
.workbench-sidebar__conversations :deep(.elx-conversations-item__menu) { color: var(--color-text-muted, #89837b); }
.workbench-sidebar__conversation-title { display: block; min-width: 0; overflow: hidden; color: var(--color-text-secondary, #625f59); font-size: 13px; font-weight: 500; text-overflow: ellipsis; white-space: nowrap; }
.workbench-sidebar__empty { margin: 14px 10px; color: var(--color-text-muted, #89837b); font-size: 12px; line-height: 1.5; }
.workbench-sidebar__error { margin: 5px 9px 8px; padding: 8px; border-radius: 8px; background: color-mix(in srgb, var(--color-danger, #ad4f43) 7%, transparent); color: var(--color-text-secondary, #625f59); font-size: 11.5px; line-height: 1.45; }
.workbench-sidebar__error button { display: block; margin-top: 5px; padding: 0; border: 0; background: transparent; color: var(--color-primary, #bb664b); font: inherit; font-weight: 600; cursor: pointer; }
.workbench-sidebar__collapsed-conversation { display: grid; width: 32px; height: 32px; margin: 2px auto; place-items: center; border: 0; border-radius: 8px; background: transparent; color: var(--color-text-muted, #89837b); cursor: pointer; }
.workbench-sidebar__collapsed-conversation:hover, .workbench-sidebar__collapsed-conversation.is-active { background: color-mix(in srgb, var(--color-text) 7%, transparent); color: var(--color-text, #34312c); }
.workbench-sidebar__collapsed-conversation span { overflow: hidden; max-width: 24px; font-size: 11px; text-overflow: ellipsis; white-space: nowrap; }
.workbench-sidebar--collapsed .workbench-sidebar__brand-row { margin-left: 8px; margin-right: 8px; }
.workbench-sidebar--collapsed .workbench-sidebar__brand { width: 36px; padding: 0 7px; }
.workbench-sidebar--collapsed .workbench-sidebar__brand-copy,
.workbench-sidebar--collapsed .workbench-sidebar__row .workbench-sidebar__copy,
.workbench-sidebar--collapsed .workbench-sidebar__section-title { width: 0; opacity: 0; transform: translateX(8px); }
.workbench-sidebar--collapsed .workbench-sidebar__row { width: 36px; padding: 0 8px; }
.workbench-sidebar--collapsed .workbench-sidebar__section-head { justify-content: center; padding: 0; }
.workbench-sidebar--collapsed .workbench-sidebar__list { padding-top: 2px; }
.workbench-sidebar__row:focus-visible, .workbench-sidebar__brand:focus-visible, .workbench-sidebar__icon-button:focus-visible, .workbench-sidebar__collapsed-conversation:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) {
  .workbench-sidebar, .workbench-sidebar__copy, .workbench-sidebar__row, .workbench-sidebar__search { transition: none; }
  .workbench-sidebar__row:active { transform: none; }
}
</style>
