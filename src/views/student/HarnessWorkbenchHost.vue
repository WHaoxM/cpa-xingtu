<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getApiBaseUrl, getApiMode } from '@/api/config'
import { validSessionId, workbenchDocument, workbenchSelection } from '../../../agent-workbench/src/app/site-handoff'

const route = useRoute()
const router = useRouter()
const frame = ref<HTMLIFrameElement>()
const framePath = ref(workbenchDocument)
const supportedOrigin = getApiMode() === 'http' && getApiBaseUrl() === ''
const hasReference = computed(() => 'task_id' in route.query || 'resource_uri' in route.query)
const invalidSession = computed(() => 'session_id' in route.query && !validSessionId(route.query.session_id))
const reflecting = new Set<string>()

watch(() => route.query.session_id, id => {
  // The child already owns this selection. Don't reload its document in
  // response to a URL update it requested.
  if (validSessionId(id) && reflecting.has(id)) return
  framePath.value = validSessionId(id)
    ? workbenchDocument + '?' + new URLSearchParams({ session_id: id })
    : workbenchDocument
}, { immediate: true, flush: 'sync' })

async function reflect(event: MessageEvent<unknown>) {
  if (!frame.value || event.origin !== location.origin || event.source !== frame.value.contentWindow) return
  const sessionId = workbenchSelection(event.data)
  if (!sessionId || sessionId === route.query.session_id || reflecting.has(sessionId)) return
  reflecting.add(sessionId)
  try {
    await router.replace({ query: { ...route.query, session_id: sessionId } })
  } finally {
    reflecting.delete(sessionId)
  }
}

function openWithoutReference() {
  const { task_id: _task, resource_uri: _resource, ...query } = route.query
  void router.replace({ query })
}

onMounted(() => { window.addEventListener('message', reflect) })
onBeforeUnmount(() => { window.removeEventListener('message', reflect) })
</script>

<template>
  <div class="workbench-host">
    <div v-if="!supportedOrigin" class="workbench-host__notice" role="status">
      <p>原版工作台需要连接星途同源账号服务。本环境不提供此入口。</p>
      <RouterLink :to="{ name: 'dashboard' }">返回首页</RouterLink>
    </div>
    <div v-else-if="invalidSession" class="workbench-host__notice" role="alert">
      <p>此工作台链接的会话标识无效。</p>
      <RouterLink :to="{ name: 'student-ai-assistant' }">打开工作台</RouterLink>
    </div>
    <div v-else-if="hasReference" class="workbench-host__notice" role="status">
      <p>此链接包含待交接的业务资料或任务。当前不会自动加载或提交它们。</p>
      <button type="button" @click="openWithoutReference">仅打开会话</button>
    </div>
    <iframe
      v-else
      ref="frame"
      class="workbench-host__frame"
      :src="framePath"
      title="星途 Agent 工作台"
      referrerpolicy="same-origin"
      allow="clipboard-read 'self'; clipboard-write 'self'"
    />
  </div>
</template>

<style scoped>
.workbench-host { display: grid; width: 100%; height: 100dvh; min-width: 0; overflow: hidden; }
.workbench-host__frame { display: block; width: 100%; height: 100%; min-height: 0; border: 0; }
.workbench-host__notice { align-self: center; justify-self: center; padding: 24px; text-align: center; }
</style>
