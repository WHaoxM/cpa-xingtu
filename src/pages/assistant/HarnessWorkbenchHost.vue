<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { getApiBaseUrl, getApiMode } from '@/api/config'
import {
  readWorkbenchReference, referenceWasHandled, validSessionId, workbenchDocument, workbenchReferenceQuery, workbenchSelection,
} from '../../../agent-workbench/src/app/site-handoff'

const route = useRoute()
const router = useRouter()
const frame = ref<HTMLIFrameElement>()
const framePath = ref(workbenchDocument)
const supportedOrigin = getApiMode() === 'http' && getApiBaseUrl() === ''
const reference = computed(() => readWorkbenchReference(route.query.task_id, route.query.resource_uri))
const invalidSession = computed(() => 'session_id' in route.query && !validSessionId(route.query.session_id))
const reflecting = new Set<string>()
let clearingReferenceFor: string | undefined

watch(() => [route.query.session_id, route.query.task_id, route.query.resource_uri] as const, ([id, task, uri], old) => {
  // The child already owns this selection. Don't reload its document in
  // response to a URL update it requested.
  if (validSessionId(id) && (
    (reflecting.has(id) && old?.[1] === task && old?.[2] === uri) ||
    (clearingReferenceFor === id && task === undefined && uri === undefined)
  )) return
  const ref = readWorkbenchReference(task, uri)
  const params = new URLSearchParams(validSessionId(id) ? { session_id: id } : {})
  if (ref) for (const [name, value] of Object.entries(workbenchReferenceQuery(ref))) params.set(name, value)
  framePath.value = params.size ? `${workbenchDocument}?${params}` : workbenchDocument
}, { immediate: true, flush: 'sync' })

async function reflect(event: MessageEvent<unknown>) {
  if (!frame.value || event.origin !== location.origin || event.source !== frame.value.contentWindow) return
  const ref = reference.value
  const handledSession = ref && referenceWasHandled(event.data, ref, route.query.session_id)
  if (handledSession) {
    const { task_id: _task, resource_uri: _resource, ...query } = route.query
    clearingReferenceFor = handledSession
    try {
      await router.replace({ query: { ...query, session_id: handledSession } })
    } finally {
      clearingReferenceFor = undefined
    }
    return
  }
  // Keep a pending reference tied to the incoming link. Browsing another
  // native session must not rewrite which session would receive it on refresh.
  if (ref) return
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
    <div v-else-if="reference === null" class="workbench-host__notice" role="alert">
      <p>此链接的业务资料或任务标识无效。没有关联或发送资料。</p>
      <button type="button" @click="openWithoutReference">不带资料打开</button>
    </div>
    <iframe
      v-else
      ref="frame"
      class="workbench-host__frame"
      :src="framePath"
      title="星途 Agent 工作台"
      referrerpolicy="same-origin"
      allow="clipboard-read 'self'; clipboard-write 'self'; microphone 'self'"
    />
  </div>
</template>

<style scoped>
.workbench-host { display: grid; width: 100%; height: 100dvh; min-width: 0; overflow: hidden; }
.workbench-host__frame { display: block; width: 100%; height: 100%; min-height: 0; border: 0; }
.workbench-host__notice { align-self: center; justify-self: center; padding: 24px; text-align: center; }
</style>
