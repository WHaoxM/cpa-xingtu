<!-- 页面：AI助手；路由：student/ai-assistant（student-ai-assistant）；角色：STUDENT -->
<script setup lang="ts">
import { ref, computed, nextTick, watch, onBeforeUnmount, onMounted, toRef, provide } from 'vue'
import {storeToRefs} from 'pinia'
import {useAgentTaskStore} from '@/stores/agentTask'
import {taskCompanionEnabled,unifiedConversationEnabled} from '@/composables/taskCompanionFeature'
import AgentStreamAnswer from '@/components/agent/AgentStreamAnswer.vue'
import RunInteractionCard from '@/components/agent/RunInteractionCard.vue'
import ConversationQueue from '@/components/agent/ConversationQueue.vue'
import AgentArtifactPanel from '@/components/agent/AgentArtifactPanel.vue'
import WorkbenchSidebar from '@/components/agent/WorkbenchSidebar.vue'
import PromptBar from '@/components/agent/PromptBar.vue'
import SelectionActionToolbar from '@/components/agent/SelectionActionToolbar.vue'
import { agentArtifactPanelKey } from '@/composables/agentArtifactPanel'
import { useRouter, useRoute } from 'vue-router'
import { Icon } from '@iconify/vue'
import { Attachments, FilesCard, Bubble, Prompts, Thinking, Welcome, XSender } from 'vue-element-plus-x'
import { useLearningStore, useAgentChatStore, useUserStore } from '@/stores'
import { useResumeStore } from '@/stores/resume'
import { usePageEntrance } from '@/composables/usePageEntrance'
import { useChatAttachments } from '@/composables/useChatAttachments'
import { useSpeechInput } from '@/composables/useSpeechInput'
import { isCareerResourceUri, isPipelineTaskId } from '@/composables/useAgentResourceHandoff'
import { renderMarkdown } from '@/utils/markdown'
import { ComposerDraftSynchronizer } from '@/utils/composerDraftSync'
import { getApiMode } from '@/api/config'
import { getAgentSessionId } from '@/api/agent'
import { mountSessionResources } from '@/api/agentMedia'
import { getPipelineStatus, getPipelineEvents } from '@/api/pipeline'
import { toFriendlyApiError } from '@/api/types'
import { CURRENT_USER_ID } from '@/mock/data'
import type { AIMessage, AIToolCall, ArtifactRef } from '@/types'
import MessagePartsRenderer from '@/components/agent/MessagePartsRenderer.vue'
import AgentMark from '@/components/agent/AgentMark.vue'
import GlowCloud from '@/components/agent/GlowCloud.vue'
import MessageActions from '@/components/agent/MessageActions.vue'
import TaskNextActions from '@/components/agent/TaskNextActions.vue'
import AgentRunConversationCard from '@/components/agent/AgentRunConversationCard.vue'
import ExpertDirectory from '@/components/agent/ExpertDirectory.vue'
import { workspaceExperts, type WorkspaceExpert } from '@/components/agent/expertCatalog'

function resolveStudentId(): string {
  try {
    return useUserStore().currentUser?.id || (getApiMode() === 'http' ? '' : CURRENT_USER_ID)
  } catch {
    return getApiMode() === 'http' ? '' : CURRENT_USER_ID
  }
}

const { pageRef } = usePageEntrance()
const router = useRouter()
const route = useRoute()
const learningStore = useLearningStore()
const agentChat = useAgentChatStore()
const task = useAgentTaskStore()
const resumeStore = useResumeStore()
const httpMediaRefs = storeToRefs(task)
const {
  attachments,
  busy: attachmentsBusy,
  addFiles,
  removeAttachment,
  clearAttachments,
  readyFileIds,
  takeAttachmentsByFileIds,
  restoreTakenAttachments,
} = taskCompanionEnabled ? {
  attachments:httpMediaRefs.attachments,busy:httpMediaRefs.attachmentsBusy,
  addFiles:task.addFiles,removeAttachment:task.removeAttachment,
  clearAttachments:task.clearAttachments,readyFileIds:task.readyFileIds,
  takeAttachmentsByFileIds:task.takeAttachmentsByFileIds,
  restoreTakenAttachments:task.restoreTakenAttachments,
} : useChatAttachments()

const messages = computed(() => agentChat.messages)
const latestActionPlanHandoff = computed(() => {
  for (let mi = messages.value.length - 1; mi >= 0; mi--) {
    const message = messages.value[mi]
    if (message?.role !== 'assistant') continue
    const handoff = [...(message.parts || [])].reverse().find(part => part.type === 'action_plan_handoff')
    // A handoff is actionable only while the latest assistant turn still asks
    // for its clarification. Looking back through older turns resurrected an
    // already-completed handoff after plan creation and attached it to every
    // later chat request.
    return handoff?.type === 'action_plan_handoff' ? handoff : null
  }
  return null
})
const inputMessage = taskCompanionEnabled?toRef(task,'draft'):ref('')
const messagesContainer = ref<HTMLDivElement>()
const fileInputRef = ref<HTMLInputElement>()
const composerInputRef = ref<InstanceType<typeof XSender>>()
const activeArtifact = ref<ArtifactRef | null>(null)
const artifactReturnFocus = ref<HTMLElement | null>(null)
const selectionToolbar = ref<{ text: string; left: number; top: number; sessionId: string } | null>(null)
const loading = ref(false)
let legacySendSequence = 0
const isHttpMode = computed(() => getApiMode() === 'http')
const composerRestoring = ref(getApiMode() === 'http')
const sessionViewReady = ref(false)
const sessionRestoreError = ref('')
const sessionTransitionLabel = ref('正在恢复所选对话…')
const sessionRestorePending = computed(() => !sessionViewReady.value
  || (isHttpMode.value && (composerRestoring.value || agentChat.switching
    || (taskCompanionEnabled && !!agentChat.activeSessionId && task.sessionId === agentChat.activeSessionId
      && !task.context && !task.error)
    || (taskCompanionEnabled && !!agentChat.activeSessionId && task.sessionId === agentChat.activeSessionId
      && !!task.activeRunId && task.runControlSnapshot?.run_id !== task.activeRunId && !task.runControlError))))
const sessionViewError = computed(() => sessionRestoreError.value || agentChat.sessionListError || agentChat.historyError
  || (isHttpMode.value && taskCompanionEnabled && !!agentChat.activeSessionId
    && task.sessionId === agentChat.activeSessionId && !task.context ? task.error : '')
  || (taskCompanionEnabled && !!agentChat.activeSessionId && !messages.value.length
    && !!task.activeRunId && task.runControlError ? task.runControlError : ''))
watch(()=>task.busy,value=>{if(taskCompanionEnabled)loading.value=value})
watch(()=>resolveStudentId(),()=>{legacySendSequence++;if(!unifiedConversationEnabled)loading.value=false},{flush:'sync'})
const sessionStartError = ref('')
const sidebarOpen = ref(true)
const visibleAgentRunState = computed(() => taskCompanionEnabled && interactionMode.value === 'agent'
  && (!!task.runControlSnapshot || !!task.runControlError))
const isInitialState = computed(() => !sessionRestorePending.value && !sessionViewError.value
  && messages.value.length === 0 && !visibleAgentRunState.value)
const isEmptyChat = computed(() => isInitialState.value)
function taskRunIdForMessage(message: AIMessage): string {
  if (!taskCompanionEnabled || interactionMode.value !== 'agent') return ''
  for (const prefix of ['task-user-', 'task-reply-']) {
    if (message.id.startsWith(prefix)) return message.id.slice(prefix.length)
  }
  const outcomeRunId = message.outcome?.run_id
  if (outcomeRunId && (task.activeRunId === outcomeRunId
    || task.context?.turns?.some(turn => turn.run_id === outcomeRunId))) return outcomeRunId
  return ''
}
function shouldShowTaskRunCard(message: AIMessage): boolean {
  const runId = taskRunIdForMessage(message)
  if (!runId) return false
  if (message.id.startsWith('task-reply-')) return true
  if (message.id.startsWith('task-user-')) {
    return !messages.value.some(candidate => candidate.role === 'assistant'
      && (candidate.id === `task-reply-${runId}` || candidate.outcome?.run_id === runId))
  }
  return message.role === 'assistant' && message.outcome?.run_id === runId
}
function taskRunSnapshotForMessage(message: AIMessage) {
  const runId = taskRunIdForMessage(message)
  const timeline = task.runTimelineById[runId]
  return timeline?.run || (task.runControlSnapshot?.run_id === runId ? task.runControlSnapshot : null)
}
function taskRunTimelineForMessage(message: AIMessage) {
  return task.runTimelineById[taskRunIdForMessage(message)]
}
function taskRunFallbackStatus(message: AIMessage): string {
  const runId = taskRunIdForMessage(message)
  return task.context?.turns?.find(turn => turn.run_id === runId)?.status || ''
}
function isCurrentTaskRunMessage(message: AIMessage): boolean {
  return !!taskRunIdForMessage(message) && taskRunIdForMessage(message) === task.activeRunId
}
function messageForStudentView(message: AIMessage): AIMessage {
  // Legacy `thinking` text has no verified public provenance. Keep it in the
  // stored record, but never pass it into the student-facing renderer.
  if (!message.thinking) return message
  const visibleMessage = { ...message }
  delete visibleMessage.thinking
  return visibleMessage
}

function openArtifactPanel(artifact: ArtifactRef) {
  artifactReturnFocus.value = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
  activeArtifact.value = artifact
}

function closeArtifactPanel(restoreFocus = true) {
  activeArtifact.value = null
  const returnFocus = artifactReturnFocus.value
  artifactReturnFocus.value = null
  if (restoreFocus && returnFocus?.isConnected) {
    void nextTick(() => returnFocus.focus())
  }
}

provide(agentArtifactPanelKey, { open: openArtifactPanel })

function closeSelectionToolbar() {
  selectionToolbar.value = null
}

function onSelectionDismissPointerDown(event: PointerEvent) {
  if (!(event.target instanceof Element)) return
  if (event.target.closest('.selection-action-toolbar, .msg--assistant-bubble')) return
  closeSelectionToolbar()
}

function selectionNodeElement(node: Node): HTMLElement | null {
  if (node instanceof HTMLElement) return node
  return node.parentElement
}

function onAssistantTextSelection(event: MouseEvent | KeyboardEvent) {
  const host = event.currentTarget as HTMLElement
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.toString().trim()) {
    closeSelectionToolbar()
    return
  }

  const range = selection.getRangeAt(0)
  const start = selectionNodeElement(range.startContainer)
  const end = selectionNodeElement(range.endContainer)
  const startBody = start?.closest('.msg__body')
  const endBody = end?.closest('.msg__body')
  if (!startBody || !endBody
    || startBody.closest('.msg--assistant-bubble') !== host
    || endBody.closest('.msg--assistant-bubble') !== host) {
    closeSelectionToolbar()
    return
  }

  const bounds = range.getBoundingClientRect()
  const halfWidth = Math.min(240, Math.max(0, window.innerWidth / 2 - 12))
  const center = bounds.left + bounds.width / 2
  const left = Math.round(Math.min(window.innerWidth - halfWidth - 12, Math.max(halfWidth + 12, center)))
  const top = Math.round(bounds.bottom + 58 < window.innerHeight ? bounds.bottom + 8 : Math.max(8, bounds.top - 48))
  selectionToolbar.value = {
    text: selection.toString().trim(),
    left,
    top,
    sessionId: agentChat.activeSessionId || '',
  }
}

function prepareSelectionPrompt(instruction: string) {
  const selected = selectionToolbar.value
  if (!selected || composerReadOnly.value) return
  if (selected.sessionId !== (agentChat.activeSessionId || '')) {
    closeSelectionToolbar()
    return
  }

  const quoted = selected.text.split(/\r?\n/u).map(line => `> ${line}`).join('\n')
  const prompt = `${instruction}\n\n${quoted}`
  const existingDraft = inputMessage.value
  inputMessage.value = existingDraft
    ? `${existingDraft}${existingDraft.endsWith('\n') ? '\n' : '\n\n'}${prompt}`
    : prompt
  closeSelectionToolbar()
  void nextTick(() => composerInputRef.value?.focus())
}

watch(() => agentChat.activeSessionId, (sessionId, previousSessionId) => {
  if (sessionId === previousSessionId) return
  closeSelectionToolbar()
  closeMentionMenu()
  closeArtifactPanel(false)
})
function refreshTaskRunMessage(runId: string): void {
  if (runId === task.activeRunId) void task.refreshAgentRun()
  else void task.loadAgentRunTimeline(runId)
}
const pendingTaskRef = ref<{ task_id: string; pipeline: string; status: string } | null>(null)
const taskRefError = ref('')
const pendingRouteRefSession = ref('')
const pendingResourceUri = computed(() => isHttpMode.value && isCareerResourceUri(route.query.resource_uri)
  ? route.query.resource_uri as string : '')
const pendingResourceLabel = computed(() => {
  if (!pendingResourceUri.value) return ''
  if (pendingResourceUri.value.startsWith('career://me/reports/')) return '这份岗位报告'
  if (pendingResourceUri.value.startsWith('career://me/explorations/')) return '这次方向探索'
  if (pendingResourceUri.value === 'career://me/resume') return '你的已确认简历'
  if (pendingResourceUri.value === 'career://me/portrait') return '你的当前画像'
  return '你的业务资料'
})
const resourceRefError = computed(() => route.query.resource_uri && !pendingResourceUri.value
  ? '无效的业务资料引用' : '')
function clearConsumedReferenceQuery(taskId?:string,resourceUri?:string) {
  const query={...route.query}
  let changed=false
  if(taskId&&query.task_id===taskId){delete query.task_id;changed=true}
  if(resourceUri&&query.resource_uri===resourceUri){delete query.resource_uri;changed=true}
  if(changed)void router.replace({query})
}
watch(()=>[route.query.task_id,route.query.resource_uri,agentChat.activeSessionId] as const,
  ([taskId,resourceUri,sessionId],previous)=>{
    const hasRouteReference=typeof taskId==='string'||typeof resourceUri==='string'
    if(!hasRouteReference){pendingRouteRefSession.value='';return}
    if(taskId!==previous?.[0]||resourceUri!==previous?.[1]||!pendingRouteRefSession.value)
      pendingRouteRefSession.value=sessionId||''
  },{immediate:true,flush:'sync'})
const routeReferenceSessionMismatch=computed(()=>{
  const hasPendingReference=!!pendingTaskRef.value||!!pendingResourceUri.value
    ||typeof route.query.task_id==='string'||typeof route.query.resource_uri==='string'
  return hasPendingReference&&!!pendingRouteRefSession.value
    &&!!agentChat.activeSessionId&&agentChat.activeSessionId!==pendingRouteRefSession.value
})
let taskRefLoadSeq = 0
watch(() => route.query.task_id, async raw => {
  const seq = ++taskRefLoadSeq
  pendingTaskRef.value = null
  taskRefError.value = ''
  if (!isHttpMode.value || typeof raw !== 'string') return
  if (!isPipelineTaskId(raw)) {
    taskRefError.value = '无效的任务引用'
    return
  }
  try {
    const env = await getPipelineEvents(raw)
    if (seq !== taskRefLoadSeq) return
    if (!env.success || !env.data?.task) throw new Error(env.error || '任务引用不可用')
    pendingTaskRef.value = env.data.task
  } catch (e) {
    if (seq !== taskRefLoadSeq) return
    taskRefError.value = e instanceof Error ? e.message : '任务引用不可用'
  }
}, { immediate: true })

onMounted(async () => {
  document.addEventListener('pointerdown', onSelectionDismissPointerDown)
  window.addEventListener('resize', closeSelectionToolbar)
  try {
    await agentChat.bootstrap()
    if (agentChat.sessionListError) {
      sessionRestoreError.value = agentChat.sessionListError
      return
    }
    const requestedSession = typeof route.query.session_id === 'string' ? route.query.session_id : ''
    if (requestedSession) {
      sessionTransitionLabel.value = '正在恢复所选对话…'
      await onSelectConversation(requestedSession, true)
    }
    if (agentChat.historyError) {
      sessionRestoreError.value = agentChat.historyError
      return
    }
    if (taskCompanionEnabled) await task.ensure()
    const requestedMode = route.query.interaction_mode
    if (!unifiedConversationEnabled && (requestedMode === 'ask' || requestedMode === 'agent' || requestedMode === 'experts')) {
      setInteractionMode(requestedMode)
    }
    if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen.value = false
  } catch (error) {
    sessionRestoreError.value = error instanceof Error ? error.message : '当前对话暂时无法恢复，请重试读取。'
  } finally {
    sessionViewReady.value = true
    composerRestoring.value = false
  }
})

let deferredRouteSessionId = ''

// Keep the selected task in the existing deep link, not private browser caches.
// Wait until an incoming link has been restored before reflecting selection.
watch([() => agentChat.activeSessionId, composerRestoring, sessionViewReady, sessionViewError, sessionRestorePending], ([sid, restoring, ready, error, pending]) => {
  if (taskCompanionEnabled && ready && !restoring && !pending && !error && sid
    && (!deferredRouteSessionId || deferredRouteSessionId === sid) && route.query.session_id !== sid) {
    void router.replace({query:{...route.query,session_id:sid}})
  }
})

watch(() => route.query.session_id, rawSessionId => {
  if (typeof rawSessionId !== 'string' || !rawSessionId) {
    deferredRouteSessionId = ''
    return
  }
  if (rawSessionId === agentChat.activeSessionId) {
    deferredRouteSessionId = ''
    return
  }
  if (!sessionViewReady.value || sessionRestorePending.value) {
    deferredRouteSessionId = rawSessionId
    return
  }
  deferredRouteSessionId = ''
  void onSelectConversation(rawSessionId)
}, { flush: 'post' })

watch([sessionViewReady, sessionRestorePending], ([ready, pending]) => {
  const targetSessionId = deferredRouteSessionId
  if (!ready || pending || !targetSessionId) return
  if (targetSessionId === agentChat.activeSessionId) {
    deferredRouteSessionId = ''
    return
  }
  deferredRouteSessionId = ''
  void onSelectConversation(targetSessionId)
}, { flush: 'post' })

/** Transport modes remain available, but task intent leads the UI rather than technical labels. */
type InteractionMode = 'ask' | 'agent' | 'experts'
const interactionMode = ref<InteractionMode>('agent')
const modeOptions: { id: InteractionMode; label: string; tip: string }[] = [
  { id: 'agent', label: '自动处理', tip: '按需使用工作台工具，过程与结果可回看' },
  { id: 'ask', label: '直接回答', tip: '围绕当前问题直接回答' },
  { id: 'experts', label: '协作处理', tip: '结合专家视角讨论复杂问题' },
]
const currentMode = computed(() => unifiedConversationEnabled?{label:'主对话',tip:'按需回答、提问或使用能力；过程可展开'}:modeOptions.find(option => option.id === interactionMode.value))
const workspaceView = ref<'chat' | 'experts'>('chat')
const selectedExpert = ref<WorkspaceExpert | null>(null)
const canSendAgentFollowup = computed(() => !unifiedConversationEnabled && taskCompanionEnabled && interactionMode.value === 'agent'
  && !selectedExpert.value && task.canSendFollowup)
const currentTurnCanStop = computed(()=>unifiedConversationEnabled&&!!task.runControlSnapshot
  &&['queued','planning','planned','running','steps_completed','finalizing','waiting_input','waiting_authorization','paused','pause_requested'].includes(task.runControlSnapshot.status))
const composerBusy = computed(() => unifiedConversationEnabled?task.inputAdmissionBusy:loading.value && !canSendAgentFollowup.value)
// Task admission clears its draft on acknowledgement; keep that short phase
// locked. Ordinary reply requests clear before awaiting, so their next draft
// can be edited safely while sending remains guarded by composerBusy.
const composerReadOnly = computed(() => sessionRestorePending.value || !!sessionViewError.value || composerRestoring.value
  || (unifiedConversationEnabled && task.inputAdmissionBusy)
  || (!unifiedConversationEnabled && composerBusy.value && interactionMode.value === 'agent'))
const composerPlaceholder = computed(() => {
  if (sessionRestorePending.value) return sessionTransitionLabel.value
  if (composerRestoring.value) return '正在恢复对话…'
  if (composerBusy.value) return composerReadOnly.value ? '正在发送，请稍候…' : '可以先写下一条消息…'
  if(unifiedConversationEnabled){
    if(task.context?.queue_paused)return '消息处理已暂停，可以先写下想说的内容…'
    return '发消息，或描述你想完成的事…'
  }
  if (canSendAgentFollowup.value) return '继续补充当前任务…'
  return interactionMode.value === 'ask' ? '直接提问，或添加需要一起看的资料…' : '描述你想完成的任务…'
})
const composerMenuOpen = ref(false)
const composerMenuSection = ref<'main' | 'experts' | 'mode'>('main')
const modeMenuRef = ref<HTMLDivElement>()
const expertSearch = ref('')
const mentionOpen = ref(false)
const mentionQuery = ref('')
const mentionActiveIndex = ref(0)
const capabilityConstraints:Record<string,string>={'career-coach':'career_exploration','resume-editor':'resume_preparation','learning-mentor':'practice_review'}
const quickExperts = computed(() => workspaceExperts.filter(expert => (!unifiedConversationEnabled||!!capabilityConstraints[expert.id])&&(
  !expertSearch.value.trim() || [expert.name, expert.byline, ...expert.tags]
    .some(value => value.toLocaleLowerCase().includes(expertSearch.value.trim().toLocaleLowerCase()))
)).map(expert=>unifiedConversationEnabled&&expert.id==='learning-mentor'
  ?{...expert,name:'实践复盘',byline:'复盘已关联的实践记录'}:expert))

type ComposerMentionOption = {
  key: string
  kind: 'capability' | 'attachment' | 'reference'
  label: string
  detail: string
  expert?: WorkspaceExpert
}
const composerMentionOptions = computed<ComposerMentionOption[]>(() => {
  const query = mentionQuery.value.trim().toLocaleLowerCase()
  const options: ComposerMentionOption[] = [
    ...(unifiedConversationEnabled ? quickExperts.value.map(expert => ({
      key: `capability:${expert.id}`,
      kind: 'capability' as const,
      label: expert.name,
      detail: expert.byline,
      expert,
    })) : []),
    ...attachments.value.filter(file => file.status === 'ready').map(file => ({
      key: `attachment:${file.id}`,
      kind: 'attachment' as const,
      label: file.name,
      detail: '已选附件',
    })),
    ...(pendingResourceUri.value ? [{
      key: `reference:${pendingResourceUri.value}`,
      kind: 'reference' as const,
      label: pendingResourceLabel.value,
      detail: '本轮已关联资料',
    }] : []),
  ]
  return options.filter(option => !query || `${option.label} ${option.detail}`.toLocaleLowerCase().includes(query))
})

function closeMentionMenu(): void {
  mentionOpen.value = false
  mentionQuery.value = ''
  mentionActiveIndex.value = 0
}

function updateMentionMenu(text: string): void {
  const at = text.lastIndexOf('@')
  const previousCharacter = at > 0 ? text[at - 1] ?? '' : ''
  if (at < 0 || (at > 0 && !/\s/u.test(previousCharacter))) {
    closeMentionMenu()
    return
  }
  const suffix = text.slice(at + 1)
  if (/\s/u.test(suffix)) {
    closeMentionMenu()
    return
  }
  mentionQuery.value = suffix.replace(/^"|"$/gu, '')
  mentionOpen.value = true
  mentionActiveIndex.value = 0
}

function selectComposerMention(option: ComposerMentionOption): void {
  if (composerReadOnly.value) return
  const at = inputMessage.value.lastIndexOf('@')
  const previousCharacter = at > 0 ? inputMessage.value[at - 1] ?? '' : ''
  if (at < 0 || (at > 0 && !/\s/u.test(previousCharacter))) {
    closeMentionMenu()
    return
  }
  inputMessage.value = `${inputMessage.value.slice(0, at)}@${option.label} `
  if (option.kind === 'capability' && option.expert) chooseExpert(option.expert)
  else closeMentionMenu()
  void nextTick(() => composerInputRef.value?.focus())
}

function onComposerKeydown(event: KeyboardEvent): void {
  if (!mentionOpen.value) return
  const options = composerMentionOptions.value
  if (event.key === 'Escape') {
    event.preventDefault()
    event.stopPropagation()
    closeMentionMenu()
    return
  }
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length) {
    event.preventDefault()
    event.stopPropagation()
    const delta = event.key === 'ArrowDown' ? 1 : -1
    mentionActiveIndex.value = (mentionActiveIndex.value + delta + options.length) % options.length
    return
  }
  if ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab') {
    const option = options[mentionActiveIndex.value]
    if (!option) return
    event.preventDefault()
    event.stopPropagation()
    selectComposerMention(option)
  }
}

function toggleComposerMenu() {
  if (composerReadOnly.value) return
  closeMentionMenu()
  composerMenuOpen.value = !composerMenuOpen.value
  composerMenuSection.value = 'main'
  expertSearch.value = ''
}

function openModeMenu() {
  if (loading.value || composerReadOnly.value) return
  closeMentionMenu()
  composerMenuOpen.value = true
  composerMenuSection.value = 'mode'
  void nextTick(() => modeMenuRef.value?.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus())
}

function closeComposerMenu() {
  const restoreFocus = composerMenuOpen.value && composerMenuSection.value === 'mode'
  closeMentionMenu()
  composerMenuOpen.value = false
  composerMenuSection.value = 'main'
  if (restoreFocus) void nextTick(() => composerInputRef.value?.focus())
}

function onModeMenuKeydown(event: KeyboardEvent) {
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
  const options = Array.from((event.currentTarget as HTMLElement)
    .querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]:not(:disabled)'))
  if (!options.length) return
  const index = options.indexOf(document.activeElement as HTMLButtonElement)
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
    : (index + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
  event.preventDefault()
  options[next]?.focus()
}

function openExpertDirectory() {
  if (composerReadOnly.value) return
  if (loading.value&&!unifiedConversationEnabled) return
  if(unifiedConversationEnabled){composerMenuOpen.value=true;composerMenuSection.value='experts';return}
  closeComposerMenu()
  workspaceView.value = 'experts'
  if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen.value = false
}

function chooseExpert(expert: WorkspaceExpert, prompt?: string) {
  if (composerReadOnly.value || (loading.value&&!unifiedConversationEnabled)||task.inputAdmissionBusy) return
  if(unifiedConversationEnabled){
    const constraint=capabilityConstraints[expert.id]
    if(!constraint)return
    selectedExpert.value=expert;task.capabilityConstraint=constraint
    closeComposerMenu();workspaceView.value='chat';return
  }
  selectedExpert.value = expert
  interactionMode.value = 'experts'
  const draft = inputMessage.value.trim()
  const starter = prompt || expert.prompts[0] || `请从${expert.name}的视角帮我梳理这个任务。`
  inputMessage.value = draft ? `${draft}\n\n${prompt || `请从${expert.name}的视角给出建议。`}` : starter
  closeComposerMenu()
  workspaceView.value = 'chat'
  void nextTick(() => composerInputRef.value?.focus())
}

async function summonExpert(expert: WorkspaceExpert, prompt?: string) {
  if (loading.value) return
  // Keep the current draft, files, and session. The visible prompt—not a hidden role ID—is the input.
  chooseExpert(expert, prompt)
}

function setInteractionMode(mode: InteractionMode) {
  if(unifiedConversationEnabled)return
  interactionMode.value = mode
  if (mode !== 'experts') selectedExpert.value = null
}

function chooseInteractionMode(mode: InteractionMode) {
  if (loading.value || composerRestoring.value) return
  setInteractionMode(mode)
  closeComposerMenu()
}

function removeSelectedExpert() {
  task.capabilityConstraint=null
  selectedExpert.value = null
  interactionMode.value = 'agent'
}

function applyUpgradeHint(to?: string) {
  if (to === 'ask' || to === 'agent' || to === 'experts') {
    setInteractionMode(to)
  }
}

/* ── 流式 / 思考 ── */
const streamingMsgId = ref<string | null>(null)
const streamingContent = ref('')
const isThinking = ref(false)
const isProcessing = ref(false)
const liveThinkingOpen = ref(true)
const thinkingStreamText = ref('')
const thinkingStartTime = ref(0)
const thinkingElapsed = ref(0)
const expandedThinkingIds = ref<Set<string>>(new Set())
const expandedToolArgs = ref<Set<string>>(new Set())
const processingLabel = ref('正在处理')
let streamTimer: ReturnType<typeof setInterval> | null = null
let thinkTimer: ReturnType<typeof setInterval> | null = null
let elapsedTimer: ReturnType<typeof setInterval> | null = null
const pollTimers = new Map<string, ReturnType<typeof setInterval>>()

const lastVoiceTurnId = ref<string | null>(null)
const voiceBoundText = ref('')
const {
  supported: speechSupported,
  listening: speechListening,
  error: speechError,
  interim: speechInterim,
  turnId: speechTurnId,
  toggle: toggleSpeech,
} = useSpeechInput({
  getSessionId: () => getAgentSessionId(),
  getStudentId: () => resolveStudentId(),
  onInterim: (text) => {
    if (text && !inputMessage.value) processingLabel.value = '正在听写…'
  },
  onResult: (text) => {
    lastVoiceTurnId.value = speechTurnId.value
    voiceBoundText.value = text
    inputMessage.value = inputMessage.value
      ? `${inputMessage.value.trim()} ${text}`
      : text
  },
})

watch(inputMessage, (v) => {
  // User edited away from speech transcript → drop sticky voice_turn_id
  if (lastVoiceTurnId.value && voiceBoundText.value) {
    const t = (v || '').trim()
    if (t && t !== voiceBoundText.value && !t.endsWith(voiceBoundText.value)) {
      lastVoiceTurnId.value = null
      voiceBoundText.value = ''
    }
  }
})

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', onSelectionDismissPointerDown)
  window.removeEventListener('resize', closeSelectionToolbar)
  clearAllTimers()
  stopAllPolls()
})

function clearAllTimers() {
  if (streamTimer) { clearInterval(streamTimer); streamTimer = null }
  if (thinkTimer) { clearInterval(thinkTimer); thinkTimer = null }
  if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null }
}

function stopAllPolls() {
  for (const t of pollTimers.values()) clearInterval(t)
  pollTimers.clear()
}

function formatThinkingProse(steps: string[]): string {
  return steps
    .map(step => step.replace(/\.\.\.$/u, '。').replace(/\.\.\./gu, '。').trim())
    .filter(Boolean)
    .join('\n\n')
}

function thoughtLabel(seconds?: number): string {
  if (seconds == null || seconds <= 0) return '思考过程'
  const n = Math.max(1, Math.round(Number(seconds)))
  return `思考了 ${n} 秒`
}

const quickPrompts = [
  { label: '职业方向', text: '帮我分析适合的职业方向' },
  { label: '能力画像', text: '查看我的能力画像' },
  { label: '学习计划', text: '制定本周学习计划' },
  { label: '技能自评', text: '做一次技能自评' },
  { label: '岗位匹配', text: '我和目标岗位差距有多大？' },
]
const promptItems = [
  ...quickPrompts.map(prompt => ({
    key: prompt.label,
    label: prompt.label,
    itemStyle: { background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius-pill)' },
    itemHoverStyle: { background: 'var(--chat-rail-bg)', borderColor: 'var(--color-primary)' },
  })),
  {
    key: 'explore-experts',
    label: '探索专家',
    itemStyle: { background: 'var(--color-surface)', border: '1px solid var(--color-primary)', borderRadius: 'var(--radius-pill)' },
    itemHoverStyle: { background: 'var(--chat-rail-bg)', borderColor: 'var(--color-primary)' },
  },
]

const conversationItems = computed(() => {
  return agentChat.sidebarItems
    .map(conversation => ({
      ...conversation,
      id: conversation.sessionId,
      label: displayUserText(conversation.title || '') || '新对话',
      disabled: (loading.value&&!unifiedConversationEnabled) || agentChat.switching || sessionRestorePending.value,
    }))
})

const attachmentCards = computed(() => attachments.value.map(attachment => ({
  uid: attachment.id,
  name: attachment.name,
  fileSize: attachment.size,
  status: attachment.status === 'ready' ? 'done' as const : attachment.status === 'error' ? 'error' as const : 'uploading' as const,
  errorTip: attachment.error,
  showDelIcon: true,
})))

const composerDraftSynchronizer = new ComposerDraftSynchronizer()
function composerScopeKey(): string {
  return JSON.stringify([resolveStudentId(), agentChat.activeSessionId || ''])
}

watch([inputMessage, composerInputRef, () => resolveStudentId(), () => agentChat.activeSessionId, composerRestoring], ([text]) => {
  const scopeKey = composerScopeKey()
  void composerDraftSynchronizer.schedule(
    () => composerInputRef.value,
    text,
    (candidate) => candidate === inputMessage.value && scopeKey === composerScopeKey(),
    (actualText) => {
      if (!composerRestoring.value && scopeKey === composerScopeKey() && scopeKey === composerCompositionScope) {
        inputMessage.value = actualText
      }
    },
    () => !composerRestoring.value && scopeKey === composerScopeKey()
      && (!composerCompositionScope || composerCompositionScope === scopeKey),
  ).then(() => {
    if (scopeKey === composerScopeKey() && !composerRestoring.value && !composerIsComposing()) {
      composerCompositionScope = scopeKey
    }
  }).catch(() => {
    // Keep the Vue draft intact if the editor's asynchronous write fails.
    console.warn('AI composer draft sync failed')
  })
},{flush:'post'})

let composerCompositionScope = ''
function composerIsComposing(): boolean {
  const composing = !!composerInputRef.value?.getSender()?.chatEditor.isComposition
  if (composing && !composerCompositionScope) composerCompositionScope = composerScopeKey()
  return composing
}

let composerCompositionTarget: HTMLElement | null = null
async function reconcileComposerAfterComposition(scopeKey: string) {
  const sender = composerInputRef.value?.getSender()
  if (!sender) return
  await sender.nextTick()
  await sender.nextTick()
  if (composerInputRef.value?.getSender() !== sender || sender.chatEditor.isComposition || composerReadOnly.value
    || !scopeKey || scopeKey !== composerScopeKey() || scopeKey !== composerCompositionScope) return
  const actualText = sender.getText()
  if (!composerDraftSynchronizer.shouldIgnoreChange(actualText)) {
    inputMessage.value = actualText
    updateMentionMenu(actualText)
  }
}

function onComposerCompositionStart() {
  composerCompositionScope = composerScopeKey()
}

function onComposerCompositionEnd() {
  void reconcileComposerAfterComposition(composerCompositionScope)
}

watch(composerInputRef, component => {
  composerCompositionTarget?.removeEventListener('compositionstart', onComposerCompositionStart)
  composerCompositionTarget?.removeEventListener('compositionend', onComposerCompositionEnd)
  composerCompositionTarget = component?.getSender()?.chatElement.richText || null
  composerCompositionTarget?.addEventListener('compositionstart', onComposerCompositionStart)
  composerCompositionTarget?.addEventListener('compositionend', onComposerCompositionEnd)
}, { flush: 'post', immediate: true })

onBeforeUnmount(() => {
  composerDraftSynchronizer.cancel()
  composerCompositionTarget?.removeEventListener('compositionstart', onComposerCompositionStart)
  composerCompositionTarget?.removeEventListener('compositionend', onComposerCompositionEnd)
  composerCompositionTarget = null
})

function onSenderChange() {
  if (composerReadOnly.value || composerIsComposing()) return
  const actualText = composerInputRef.value?.getModelValue().text || ''
  if (composerDraftSynchronizer.shouldIgnoreChange(actualText)) return
  inputMessage.value = actualText
  updateMentionMenu(actualText)
}

function onSenderSubmit() {
  if (composerReadOnly.value) return
  if (composerIsComposing()) {
    sessionStartError.value = '输入法正在组合文字，请确认输入后再发送。'
    return
  }
  const text = composerInputRef.value?.getModelValue().text || ''
  if ((!text.trim() && !readyFileIds().length && !pendingTaskRef.value && !pendingResourceUri.value) || composerBusy.value || attachmentsBusy.value) return
  closeComposerMenu()
  void sendMessage(text)
  if(!(taskCompanionEnabled&&interactionMode.value==='agent'&&(unifiedConversationEnabled||!selectedExpert.value))){
    composerInputRef.value?.clear()
    inputMessage.value = ''
  }
}

function onPromptClick(item: { key: string | number }) {
  if (item.key === 'explore-experts') { openExpertDirectory(); return }
  const prompt = quickPrompts.find(candidate => candidate.label === item.key)
  if (prompt) void prepareTask(prompt.text)
}

function onConversationChange(item: { sessionId?: string }) {
  if (item.sessionId) void onSelectConversation(item.sessionId)
}

function onSidebarNavigate(view: 'chat' | 'experts') {
  workspaceView.value = view
  closeComposerMenu()
}

function onConversationMenuCommand(command: string | number | object, item: { sessionId?: string }) {
  if (command === 'delete' && item.sessionId) void onDeleteConversation(item.sessionId)
}

function onAttachmentDelete(item: { uid?: string | number }) {
  if (item.uid != null) removeAttachment(String(item.uid))
}

async function prepareTask(prompt: string) {
  if (composerReadOnly.value) return
  if (composerIsComposing()) {
    sessionStartError.value = '输入法正在组合文字，请确认输入后再继续。'
    return
  }
  sessionStartError.value = ''
  inputMessage.value = prompt
  await nextTick()
  await composerDraftSynchronizer.flush()
  composerInputRef.value?.focus('mark')
}

function scrollToBottom() {
  nextTick(() => {
    if (messagesContainer.value) {
      messagesContainer.value.scrollTo({
        top: messagesContainer.value.scrollHeight,
        behavior: 'smooth',
      })
    }
  })
}

watch([streamingContent, thinkingStreamText, isProcessing], () => {
  scrollToBottom()
})

/**
 * Profile hint for Agent/Experts only.
 * Claude/Qoder rule: never rewrite Ask user text with cross-session resume/LTM.
 */
function buildResumePrefix(): string {
  if (interactionMode.value === 'ask') return ''
  if (!resumeStore.isParsed) return ''
  const role = resumeStore.insights?.predictedRole ?? ''
  const topSkills = resumeStore.parsedSkills.slice(0, 5).map(s => s.name).join('、')
  const targets = learningStore.targetRoles.map(r => r.role).join('、')
  const parts: string[] = []
  if (role) parts.push(`预测方向：${role}`)
  if (topSkills) parts.push(`已掌握技能：${topSkills}`)
  if (targets) parts.push(`关注方向：${targets}`)
  if (!parts.length) return ''
  return `[用户概况] ${parts.join('；')} | 询问：`
}

function simulateThinking(_steps: string[]): Promise<{ duration: number; prose: string }> {
  // Demo and HTTP share the same honest rendering policy: never invent reasoning.
  return Promise.resolve({ duration: 0, prose: '' })
}

function startProcessingWait() {
  isProcessing.value = true
  processingLabel.value = '正在处理'
  thinkingStartTime.value = Date.now()
  thinkingElapsed.value = 0
  elapsedTimer = setInterval(() => {
    thinkingElapsed.value = Math.floor((Date.now() - thinkingStartTime.value) / 1000)
  }, 200)
}

function stopProcessingWait() {
  if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null }
  isProcessing.value = false
}

function simulateStreaming(_msgId: string, _fullContent: string): Promise<void> {
  // A complete response is not a token stream. True deltas use the event contract.
  return Promise.resolve()
}

function getDisplayContent(msg: AIMessage): string {
  if (msg.id === streamingMsgId.value) return renderMarkdown(streamingContent.value)
  return renderMarkdown(msg.content)
}

function isThinkingExpanded(msgId: string): boolean {
  return expandedThinkingIds.value.has(msgId)
}

function toggleThinking(msgId: string) {
  if (expandedThinkingIds.value.has(msgId)) expandedThinkingIds.value.delete(msgId)
  else expandedThinkingIds.value.add(msgId)
}

function toggleLiveThinking() {
  liveThinkingOpen.value = !liveThinkingOpen.value
}

function toggleToolArgs(key: string) {
  if (expandedToolArgs.value.has(key)) expandedToolArgs.value.delete(key)
  else expandedToolArgs.value.add(key)
}

function pollPipelineTask(msgId: string, toolIndex: number, taskId: string) {
  const key = `${msgId}:${taskId}`
  if (pollTimers.has(key)) return

  const timer = setInterval(async () => {
    try {
      const env = await getPipelineStatus(taskId)
      const data = (env.data ?? env) as Record<string, unknown>
      const status = String(data.status || data.state || '').toLowerCase()
      const msg = agentChat.messages.find(m => m.id === msgId)
        || agentChat.conversations.flatMap(c => c.messages).find(m => m.id === msgId)
      const tool = msg?.toolCalls?.[toolIndex]
      if (!tool) return
      tool.taskStatus = status || tool.taskStatus
      if (status.includes('done') || status.includes('success') || status.includes('complet')) {
        tool.status = 'done'
        tool.summary = tool.summary || '任务已完成'
        clearInterval(timer)
        pollTimers.delete(key)
      } else if (status.includes('fail') || status.includes('error')) {
        tool.status = 'error'
        tool.summary = '任务失败'
        clearInterval(timer)
        pollTimers.delete(key)
      } else {
        tool.status = 'running'
      }
    } catch {
      /* keep polling quietly */
    }
  }, 2000)

  pollTimers.set(key, timer)
  setTimeout(() => {
    if (pollTimers.has(key)) {
      clearInterval(pollTimers.get(key)!)
      pollTimers.delete(key)
    }
  }, 60_000)
}

function startTaskPolls(msgId: string, tools: AIToolCall[] | undefined, runId: string) {
  if (!tools?.length) return
  tools.forEach((tool, i) => {
    if (tool.taskId === runId) {
      tool.status = 'running'
      pollPipelineTask(msgId, i, tool.taskId)
    }
  })
}

async function sendMessage(
  preset?: string,
  explicitHandoff?: { handoffId: string; action: 'start' | 'answer' },
) {
  if (composerReadOnly.value) return
  if (composerIsComposing()) {
    sessionStartError.value = '输入法正在组合文字，请确认输入后再发送。'
    return
  }
  const userMsg = (preset ?? inputMessage.value).trim()
  const fileIds = readyFileIds()
  const taskRef = pendingTaskRef.value
  const resourceUri = pendingResourceUri.value
  const actionHandoff = explicitHandoff || (
    latestActionPlanHandoff.value?.stage === 'awaiting_time'
      ? { handoffId: latestActionPlanHandoff.value.handoff_id, action: 'answer' as const }
      : undefined
  )
  if ((!userMsg && !fileIds.length && !taskRef && !resourceUri) || (loading.value && !canSendAgentFollowup.value&&!unifiedConversationEnabled) || attachmentsBusy.value) return
  if((taskRef||resourceUri)&&pendingRouteRefSession.value&&agentChat.activeSessionId!==pendingRouteRefSession.value){
    sessionStartError.value='这份待发送引用仍属于原会话；请切回该会话提交，或重新从资料页发起引用。'
    return
  }

  if(taskCompanionEnabled&&interactionMode.value==='agent'&&(unifiedConversationEnabled||!selectedExpert.value)&&!actionHandoff){
    try{
      sessionStartError.value=''
      if(unifiedConversationEnabled&&task.busy&&(taskRef||resourceUri)){
        sessionStartError.value='当前任务仍在执行，资料引用无法随待处理消息一起发送；已保留本次输入，请在任务完成后重试。'
        return
      }
      task.error=''
      if(taskRef||resourceUri)await task.handoff([taskRef?{task_id:taskRef.task_id}:{uri:resourceUri}])
      const fileOnly = unifiedConversationEnabled && !userMsg && fileIds.length > 0
        && !taskRef && !resourceUri && !task.planMode && !task.capabilityConstraint
      const accepted=await task.send(fileOnly ? '' : userMsg||'请一起看看这份资料',fileIds)
      const requestAccepted=accepted===true||(!unifiedConversationEnabled&&!task.error)
      if(requestAccepted){
        if(taskRef)pendingTaskRef.value=null
        clearConsumedReferenceQuery(taskRef?.task_id,resourceUri)
      }
      sessionStartError.value=task.error
      scrollToBottom()
    }catch(error){sessionStartError.value=error instanceof Error?error.message:'任务暂不可用'}
    return
  }

  if (!preset) inputMessage.value = ''
  const readyAtts = attachments.value
    .filter(a => a.status === 'ready')
    .map(a => ({ name: a.name, fileId: a.fileId }))
  // Claude/Qoder: plain text + content_parts / attachment_ids (no body dump)
  const apiPayload = userMsg
  const voiceTurn = lastVoiceTurnId.value || undefined
  const contentParts = [
    ...(userMsg ? [{ type: 'text', text: userMsg }] : []),
    ...readyAtts
      .filter(a => a.fileId)
      .map(a => ({ type: 'document', file_id: a.fileId!, title: a.name })),
    ...(voiceTurn ? [{ type: 'voice_transcript', turn_id: voiceTurn, text: '' }] : []),
    ...(taskRef ? [{ type: 'artifact_ref', task_id: taskRef.task_id }] : []),
    ...(resourceUri ? [{ type: 'resource_ref', uri: resourceUri }] : []),
    ...(actionHandoff ? [{ type: 'action_plan_handoff', handoff_id: actionHandoff.handoffId, action: actionHandoff.action }] : []),
  ]

  let submittedSessionId: string | null = null
  let submittedOwnerId = ''
  let submittedAttachments: ReturnType<typeof takeAttachmentsByFileIds> = []
  try {
    submittedSessionId = await agentChat.ensureActiveSession()
    submittedOwnerId = resolveStudentId()
  } catch (e) {
    console.warn('[ai] ensure session failed', e)
    if (userMsg && !inputMessage.value.trim()) inputMessage.value = userMsg
    sessionStartError.value = e instanceof Error ? e.message : '暂时无法开始对话，请重试。'
    return
  }
  sessionStartError.value = ''

  const now = new Date().toISOString().replace('T', ' ').substring(0, 16)
  agentChat.addMessageToSession(submittedSessionId, {
    role: 'user',
    content: userMsg || (taskRef ? '（已关联这次简历核对）' : resourceUri ? '（已引用当前业务资料）' : `（已附带 ${fileIds.length} 个附件）`),
    timestamp: now,
    attachments: readyAtts.length ? readyAtts.map(a => ({ name: a.name })) : undefined,
  })

  // Keep the sent-message chips, but remove this exact selection from the
  // composer as soon as the user message is accepted. Newer attachments are
  // independent drafts and must survive this request's completion.
  submittedAttachments = takeAttachmentsByFileIds(fileIds)
  const requestSequence = ++legacySendSequence
  const requestIsCurrent = () => requestSequence === legacySendSequence && submittedOwnerId === resolveStudentId()
  const addToSubmittedSession = (message: Parameters<typeof agentChat.addMessageToSession>[1]) => {
    if (!requestIsCurrent() || !agentChat.conversations.some(row => row.sessionId === submittedSessionId)) return null
    return agentChat.addMessageToSession(submittedSessionId!, message)
  }

  loading.value = true
  scrollToBottom()

  try {
    if (isHttpMode.value) {
      const sid = getAgentSessionId()
      const studentId = resolveStudentId()
      if (sid && fileIds.length) {
        try {
          await mountSessionResources(sid, fileIds, studentId)
        } catch (e) {
          const msg = e instanceof Error ? e.message : '附件挂载失败'
          addToSubmittedSession({
            role: 'assistant',
            content: `附件未能挂载：${msg}`,
            timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
            status: 'done',
          })
          if (submittedSessionId && agentChat.activeSessionId === submittedSessionId && requestIsCurrent()) {
            restoreTakenAttachments(submittedAttachments)
            if (userMsg && !inputMessage.value.trim()) inputMessage.value = userMsg
          }
          if(requestIsCurrent())loading.value = false
          return
        }
      }
      startProcessingWait()
      const result = await learningStore.getAIResponseFromApi(apiPayload, {
        interactionMode: actionHandoff ? 'agent' : interactionMode.value,
        // Experts ≠ 强制端到端；仅显式业务意图才由后端 detect_plan_template 选计划
        planMode: false,
        attachmentIds: fileIds,
        voiceTurnId: voiceTurn,
        contentParts,
      })
      if(submittedOwnerId!==resolveStudentId())return
      if(requestIsCurrent()){lastVoiceTurnId.value = null;voiceBoundText.value = ''}
      if (taskRef || resourceUri) {
        if(requestIsCurrent())pendingTaskRef.value = null
        clearConsumedReferenceQuery(taskRef?.task_id,resourceUri)
      }
      if(requestIsCurrent())stopProcessingWait()

      // HTTP JSON 已携带完整结果：只展示真实耗时和原文，不伪装成增量流。
      const prose = formatThinkingProse(result.thinking)
      const duration = result.elapsedSeconds
      const tools = (result.toolCalls || []).map(t => ({ ...t }))

      const aiMsg = addToSubmittedSession({
        role: 'assistant',
        content: result.content,
        timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
        thinking: prose,
        thinkingDuration: duration,
        status: 'done',
        toolCalls: tools,
        parts: result.parts,
        artifacts: result.artifacts,
        turnId: result.turnId,
        outcome: result.outcome,
        interactionMode: result.interactionMode || interactionMode.value,
        upgradeHint: result.upgradeHint,
        sessionTitle: result.sessionTitle,
        sessionSummary: result.sessionSummary,
      })
      if(!aiMsg)return

      // 后端返回 session_title 时更新侧边栏标题
      if (result.sessionTitle && submittedSessionId) {
        const conv = agentChat.conversations.find(c => c.sessionId === submittedSessionId)
        if (conv && (conv.title === '新对话' || conv.title === '对话')) {
          conv.title = result.sessionTitle
        }
      }

      // 只有后端明确给出仍在运行的 run_id，才开始轮询该权威任务。
      if (result.outcome?.status === 'running' && result.outcome.run_id) {
        startTaskPolls(aiMsg.id, tools, result.outcome.run_id)
      }
    } else {
      const result = await learningStore.getAIResponseFromApi(apiPayload)
      const { duration, prose } = await simulateThinking(result.thinking)
      const tools = (result.toolCalls || []).map(t => ({ ...t, status: 'done' as const }))

      if(submittedOwnerId!==resolveStudentId())return
      const aiMsg = addToSubmittedSession({
        role: 'assistant',
        content: result.content,
        timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
        thinking: prose,
        thinkingDuration: duration,
        status: 'streaming',
        toolCalls: tools,
        artifacts: result.artifacts,
      })
      if(!aiMsg)return

      await simulateStreaming(aiMsg.id, result.content)
      const target = agentChat.conversations.find(row=>row.sessionId===submittedSessionId)?.messages.find(m => m.id === aiMsg.id)
      if (target) target.status = 'done'
    }

    if(requestIsCurrent())selectedExpert.value = null
    void agentChat.refreshSessionList()
  } catch (e) {
    if (submittedSessionId && submittedOwnerId===resolveStudentId() && agentChat.activeSessionId === submittedSessionId) {
      restoreTakenAttachments(submittedAttachments)
      if (userMsg && !inputMessage.value.trim()) inputMessage.value = userMsg
    }
    if(submittedOwnerId!==resolveStudentId())return
    if(requestIsCurrent()){stopProcessingWait();isThinking.value = false}
    const friendly = toFriendlyApiError(e)
    if(submittedSessionId&&agentChat.conversations.some(row=>row.sessionId===submittedSessionId)){
      addToSubmittedSession({
        role: 'assistant',
        content: friendly.kind === 'network'
          ? friendly.message
          : `抱歉，这次没有拿到有效回复：${friendly.message}`,
        timestamp: new Date().toISOString().replace('T', ' ').substring(0, 16),
        status: 'done',
      })
    }
  } finally {
    if(requestIsCurrent()){loading.value = false;scrollToBottom()}
  }
}

function startActionPlan(handoffId: string) {
  if (!isHttpMode.value || loading.value || !handoffId) return
  void sendMessage('把这项差距变成一周行动计划', { handoffId, action: 'start' })
}

async function retrySessionRestore() {
  if (sessionRestorePending.value) return
  sessionRestoreError.value = ''
  composerRestoring.value = true
  sessionTransitionLabel.value = '正在重新读取所选对话…'
  try {
    if (agentChat.sessionListError) {
      const loaded = await agentChat.refreshSessionList()
      if (!loaded || agentChat.sessionListError) throw new Error(agentChat.sessionListError || '历史对话列表暂时无法读取。')
    }
    const requestedSession = typeof route.query.session_id === 'string' ? route.query.session_id : ''
    const targetSession = requestedSession || agentChat.activeSessionId || ''
    if (targetSession) await agentChat.switchSession(targetSession)
    else await agentChat.bootstrap()
    if (agentChat.sessionListError) throw new Error(agentChat.sessionListError)
    if (agentChat.historyError) throw new Error(agentChat.historyError)
    if (taskCompanionEnabled) {
      if (targetSession && task.sessionId === targetSession) await task.restore()
      else await task.ensure()
      if (targetSession && task.sessionId === targetSession && !task.context) {
        throw new Error(task.error || '任务状态暂时无法读取。')
      }
    }
  } catch (error) {
    sessionRestoreError.value = error instanceof Error ? error.message : '当前对话暂时无法恢复，请重试读取。'
  } finally {
    sessionViewReady.value = true
    composerRestoring.value = false
    sessionTransitionLabel.value = '正在恢复所选对话…'
  }
}

function canReuseCurrentBlankSession(): boolean {
  const sessionId = agentChat.activeSessionId
  const conversation = agentChat.activeConversation
  const hasRouteReference = typeof route.query.task_id === 'string' || typeof route.query.resource_uri === 'string'
  const pendingInteractions = task.activeRunId
    ? task.interactionsByRun[task.activeRunId]?.some(row => row.status === 'pending') || false
    : false
  return !!sessionId && !!conversation && conversation.messages.length === 0 && messages.value.length === 0
    && conversation.hydrated
    && !inputMessage.value.trim() && attachments.value.length === 0
    && !pendingTaskRef.value && !pendingResourceUri.value && !hasRouteReference
    && !task.pendingFollowupConfirmation && !task.retryableFollowup && !task.retryableNewTask
    && !task.context?.turns?.length && !task.context?.inbox?.length
    && !task.context?.composer_files?.length && !task.context?.latest_result
    && !task.context?.active_run_id && !task.context?.last_run_id
    && !task.activeRunId && !task.runControlSnapshot && !pendingInteractions
    && !loading.value && !isProcessing.value && !isThinking.value && !streamingMsgId.value
    && !task.busy && !task.inputAdmissionBusy && !task.inboxBusy && !task.runControlBusy
    && !task.interactionBusy && !task.followupBusy && !task.transfer && !task.error && !attachmentsBusy.value
    && !selectedExpert.value && !task.capabilityConstraint && !task.planMode
    && interactionMode.value === 'agent' && workspaceView.value === 'chat'
    && !sessionViewError.value && !sessionRestorePending.value
}

async function clearChat() {
  if (sessionRestorePending.value || sessionViewError.value || composerRestoring.value || agentChat.switching) return
  if (composerIsComposing()) {
    sessionStartError.value = '输入法正在组合文字，请确认输入后再新建会话。'
    return
  }
  sessionStartError.value=''
  onSenderChange()
  if (canReuseCurrentBlankSession()) {
    closeComposerMenu()
    workspaceView.value = 'chat'
    if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen.value = false
    return
  }
  sessionRestoreError.value = ''
  sessionTransitionLabel.value = '正在创建新对话…'
  const createdSession=await agentChat.startNewConversation()
  if(!createdSession){sessionTransitionLabel.value='正在恢复所选对话…';sessionStartError.value=agentChat.sessionListError||'新会话暂时无法创建，原会话与草稿均已保留。';return}
  closeSelectionToolbar()
  closeArtifactPanel(false)
  legacySendSequence++
  clearAllTimers()
  stopAllPolls()
  loading.value = false
  streamingMsgId.value = null
  isThinking.value = false
  isProcessing.value = false
  liveThinkingOpen.value = true
  thinkingStreamText.value = ''
  expandedThinkingIds.value = new Set()
  selectedExpert.value = null
  interactionMode.value = 'agent'
  workspaceView.value = 'chat'
  closeComposerMenu()
  inputMessage.value = ''
  clearAttachments()
  if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen.value = false
}

async function onSelectConversation(sessionId: string, initialRestore = false) {
  closeSelectionToolbar()
  closeArtifactPanel(false)
  if ((!initialRestore && loading.value && !unifiedConversationEnabled)
    || (!initialRestore && (composerRestoring.value || sessionRestorePending.value))) return
  if (sessionId === agentChat.activeSessionId) {
    workspaceView.value = 'chat'
    closeComposerMenu()
    if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen.value = false
    return
  }
  if (!initialRestore) sessionRestoreError.value = ''
  sessionTransitionLabel.value = '正在恢复所选对话…'
  if (composerIsComposing()) {
    sessionStartError.value = '输入法正在组合文字，请确认输入后再切换会话。'
    return
  }
  onSenderChange()
  clearAllTimers()
  stopAllPolls()
  legacySendSequence++
  if(!unifiedConversationEnabled)loading.value=false
  streamingMsgId.value = null
  isThinking.value = false
  isProcessing.value = false
  thinkingStreamText.value = ''
  expandedThinkingIds.value = new Set()
  selectedExpert.value = null
  interactionMode.value = 'agent'
  workspaceView.value = 'chat'
  closeComposerMenu()
  if(!taskCompanionEnabled)inputMessage.value = ''
  composerRestoring.value = isHttpMode.value
  try {
    await agentChat.switchSession(sessionId)
    if (agentChat.historyError) sessionRestoreError.value = agentChat.historyError
    if (window.matchMedia('(max-width: 760px)').matches) sidebarOpen.value = false
    await nextTick()
    scrollToBottom()
  } catch (error) {
    sessionRestoreError.value = error instanceof Error ? error.message : '当前对话暂时无法恢复，请重试读取。'
  } finally {
    if (!initialRestore) {
      composerRestoring.value = false
      sessionTransitionLabel.value = '正在恢复所选对话…'
    }
  }
}

async function onDeleteConversation(sessionId: string, e?: Event) {
  e?.stopPropagation()
  if (loading.value) return
  await agentChat.removeConversation(sessionId)
}

function openFilePicker() {
  fileInputRef.value?.click()
}

async function uploadSelectedFiles(files: FileList | File[]) {
  if (!files.length || composerReadOnly.value) return
  try {
    await agentChat.ensureActiveSession()
  } catch (err) {
    console.warn('[ai] ensure session before upload failed', err)
  }
  await addFiles(files, {
    sessionId: getAgentSessionId(),
    studentId: resolveStudentId(),
  })
}

async function onFilesSelected(e: Event) {
  const input = e.target as HTMLInputElement
  if (!input.files?.length) return
  await uploadSelectedFiles(input.files)
  input.value = ''
}

function onPastedFiles(_firstFile: File, files: FileList) {
  void uploadSelectedFiles(files)
}

function toolStatusLabel(tool: AIToolCall): string {
  if (tool.status === 'running') return tool.taskStatus ? `运行中 · ${tool.taskStatus}` : '运行中'
  if (tool.status === 'error') return '失败'
  if (tool.status === 'needs_input') return '待用户确认'
  if (tool.status === 'partial') return '部分完成'
  if (tool.status === 'unknown') return '待核验'
  return '完成'
}

/** 兼容旧消息里塞进正文的「已附带 N 个附件」 */
function displayUserContent(msg: AIMessage): string {
  return displayUserText(msg.content)
}

function displayUserText(content: string): string {
  return content
    // Exact legacy transport placeholder only; never rewrite a student's prose.
    .replace(/^（已引用任务 [A-Za-z0-9_-]+）$/u, '（已关联这次简历核对）')
    .replace(/\n*（已附带\s*\d+\s*个附件）\s*$/u, '')
    // Resource refs are server routing metadata, not text the student typed.
    // History may include the verified URI when the turn is rehydrated.
    .replace(/\s*\[业务资料引用:[^\]\n]*(?:\]|$)/gu, '')
    .trim()
}

function displayUserAttachments(msg: AIMessage): { name: string }[] {
  if (msg.attachments?.length) return msg.attachments
  const m = msg.content.match(/（已附带\s*(\d+)\s*个附件）/)
  if (!m?.[1]) return []
  const n = Math.min(6, Math.max(1, Number(m[1]) || 1))
  return Array.from({ length: n }, (_, i) => ({ name: `附件 ${i + 1}` }))
}

/** 思考正文：去掉 engine 名与小数秒，避免露出 supervisor / 5.64s */
function displayThinkingParas(thinking: string): string[] {
  return thinking
    .split(/\n\n+/)
    .map((para) => {
      let p = para.trim()
      if (!p) return ''
      if (/supervisor|langgraph|subagent|_agent/i.test(p) && /处理/.test(p)) {
        return '已整理上下文与工具结果，准备给出建议。'
      }
      p = p.replace(/[·•]\s*\d+(?:\.\d+)?\s*s\b/gi, '')
      p = p.replace(/由\s*[A-Za-z0-9_]+\s*处理/g, '已完成处理')
      return p.trim()
    })
    .filter(Boolean)
}
</script>


<template>
  <div ref="pageRef" class="ai-page page page--compact">
    <div class="ai-shell" :class="{ 'ai-shell--with-rail': sidebarOpen, 'ai-shell--with-artifact': !!activeArtifact }">
      <WorkbenchSidebar
        v-if="sidebarOpen"
        :items="conversationItems"
        :active-session-id="agentChat.activeSessionId || ''"
        :session-list-error="agentChat.sessionListError"
        :busy="(loading && !unifiedConversationEnabled) || composerRestoring || sessionRestorePending || !!sessionViewError"
        :switching="agentChat.switching"
        :view="workspaceView"
        @home="router.push('/app/dashboard')"
        @new-chat="clearChat"
        @select="onConversationChange"
        @delete="item => onConversationMenuCommand('delete', item)"
        @navigate="onSidebarNavigate"
        @retry="agentChat.bootstrap()"
      />

      <button
        v-if="sidebarOpen"
        type="button"
        class="ai-rail-backdrop"
        aria-label="关闭会话栏"
        @click="sidebarOpen = false"
      />

      <div class="ai-main" :class="{ 'ai-main--empty': workspaceView === 'chat' && isEmptyChat }">
      <header class="ai-topbar ai-topbar--chat">
        <button type="button" class="ai-topbar__home" title="返回首页" aria-label="返回首页" @click="router.push('/app/dashboard')"><Icon icon="lucide:arrow-left" :width="17" /></button>
        <button
          v-if="!sidebarOpen"
          type="button"
          class="ai-topbar__reset"
          aria-label="打开会话栏"
          @click="sidebarOpen = true"
        >
          <Icon icon="lucide:panel-left" :width="14" />
          <span>会话</span>
        </button>
        <div class="ai-topbar__identity">
          <AgentMark :size="25" class="ai-topbar__mark" />
          <div class="ai-topbar__identity-copy">
          <strong>{{ workspaceView === 'experts' ? '专家目录' : '星图 Agent' }}</strong>
          <span>{{ workspaceView === 'experts' ? '选择任务视角' : currentMode?.label }}</span>
          </div>
        </div>
        <div class="ai-topbar__spacer" />
        <button
          type="button"
          class="ai-topbar__reset ai-topbar__reset--new"
          :disabled="loading || composerRestoring || agentChat.switching || sessionRestorePending || !!sessionViewError"
          @click="clearChat"
        >
          <Icon icon="lucide:plus" :width="14" />
          <span>新任务</span>
        </button>
      </header>

      <ExpertDirectory v-if="workspaceView === 'experts'" @summon="summonExpert" />

      <template v-else>

      <div ref="messagesContainer" class="ai-messages" :class="{ 'ai-messages--empty': isEmptyChat, 'ai-messages--session-state': sessionRestorePending || !!sessionViewError }" @scroll="closeSelectionToolbar">
        <div v-if="sessionRestorePending" class="ai-session-state" role="status" aria-live="polite">
          <span class="ai-session-state__spinner" aria-hidden="true" />
          <span>{{ sessionTransitionLabel }}</span>
        </div>
        <div v-else-if="sessionViewError" class="ai-session-state ai-session-state--error" role="alert">
          <Icon icon="lucide:circle-alert" :width="18" aria-hidden="true" />
          <div class="ai-session-state__copy">
            <strong>当前对话尚未恢复</strong>
            <p>{{ sessionViewError }}</p>
            <small>没有切换显示其他对话内容。</small>
          </div>
          <button type="button" :disabled="sessionRestorePending" @click="retrySessionRestore">重新读取</button>
        </div>
        <template v-else-if="isInitialState">
          <div class="welcome">
            <GlowCloud v-if="isEmptyChat" class="welcome__companion" :background="true" />
            <Welcome
              class="welcome__component"
              variant="borderless"
              title="今天想完成什么？"
              description="提问、上传材料，或选择专家视角来组织一项任务。"
              :style="{ '--elx-welcome-filled-bg': 'transparent', '--elx-welcome-title-color': 'var(--color-text)', '--elx-welcome-description-color': 'var(--color-text-muted)' }"
            />
            <div class="welcome__shortcuts" aria-label="快捷任务">
              <Prompts
                class="welcome__prompts"
                :items="promptItems"
                :wrap="true"
                @item-click="onPromptClick"
              >
                <template #icon="{ item }"><Icon :icon="item.key === 'explore-experts' ? 'lucide:users-round' : 'lucide:arrow-up-right'" :width="13" /></template>
              </Prompts>
            </div>
          </div>
        </template>

        <template v-else>
          <div class="msg-list">
            <template v-for="msg in messages" :key="msg.id">
              <template v-if="msg.role === 'user'">
              <div class="msg msg--user">
                <div class="msg__user-col">
                  <div v-if="displayUserAttachments(msg).length" class="msg__atts">
                    <span
                      v-for="(att, ai) in displayUserAttachments(msg)"
                      :key="`${msg.id}-a-${ai}`"
                      class="msg__att"
                    >
                      <Icon icon="lucide:file-text" :width="12" />
                      {{ att.name }}
                    </span>
                  </div>
                  <Bubble class="ai-bubble ai-bubble--user" placement="end" variant="filled" shape="corner" avatar-size="0px" avatar-gap="0px" max-width="100%">
                    <template #content><span class="msg__bubble-text">{{ displayUserContent(msg) }}</span></template>
                  </Bubble>
                </div>
              </div>
              <div v-if="shouldShowTaskRunCard(msg)" class="msg msg--assistant msg--run">
                <AgentMark :size="28" />
                <div class="msg__stack">
                  <AgentRunConversationCard
                    :owner-key="resolveStudentId()"
                    :session-id="task.sessionId || agentChat.activeSessionId || ''"
                    :run-id="taskRunIdForMessage(msg)"
                    :run="taskRunSnapshotForMessage(msg)"
                    :fallback-status="taskRunFallbackStatus(msg)"
                    :events="taskRunTimelineForMessage(msg)?.events || []"
                    :sync-state="taskRunTimelineForMessage(msg)?.syncState || 'idle'"
                    :sync-error="taskRunTimelineForMessage(msg)?.syncError || ''"
                    :busy="isCurrentTaskRunMessage(msg) && task.runControlBusy"
                    :control-error="isCurrentTaskRunMessage(msg) ? task.runControlError : ''"
                    :save-state="isCurrentTaskRunMessage(msg) ? task.runSaveState : null"
                    :saved-plan="isCurrentTaskRunMessage(msg) ? task.savedRunPlan : null"
                    :interactive="isCurrentTaskRunMessage(msg) && !!taskRunSnapshotForMessage(msg)"
                    @load-history="task.loadAgentRunTimeline"
                    @control="task.controlAgentRun"
                    @resume="task.resumeAgentRun"
                    @save="task.saveAgentRunPlan"
                    @refresh="refreshTaskRunMessage"
                    @read-saved-plan="task.readSavedAgentRunPlan"
                  />
                </div>
              </div>
              </template>

              <div v-else class="msg msg--assistant msg--assistant-bubble" @mouseup="onAssistantTextSelection" @keyup="onAssistantTextSelection">
                <Bubble class="ai-bubble ai-bubble--assistant" placement="start" no-style max-width="100%">
                  <template #avatar><AgentMark :size="28" /></template>
                  <template #content>
                    <div class="msg__stack">
                      <AgentRunConversationCard
                        v-if="shouldShowTaskRunCard(msg)"
                        :owner-key="resolveStudentId()"
                        :session-id="task.sessionId || agentChat.activeSessionId || ''"
                        :run-id="taskRunIdForMessage(msg)"
                        :run="taskRunSnapshotForMessage(msg)"
                        :fallback-status="taskRunFallbackStatus(msg)"
                        :events="taskRunTimelineForMessage(msg)?.events || []"
                        :sync-state="taskRunTimelineForMessage(msg)?.syncState || 'idle'"
                        :sync-error="taskRunTimelineForMessage(msg)?.syncError || ''"
                        :busy="isCurrentTaskRunMessage(msg) && task.runControlBusy"
                        :control-error="isCurrentTaskRunMessage(msg) ? task.runControlError : ''"
                        :save-state="isCurrentTaskRunMessage(msg) ? task.runSaveState : null"
                        :saved-plan="isCurrentTaskRunMessage(msg) ? task.savedRunPlan : null"
                        :interactive="isCurrentTaskRunMessage(msg) && !!taskRunSnapshotForMessage(msg)"
                        @load-history="task.loadAgentRunTimeline"
                        @control="task.controlAgentRun"
                        @resume="task.resumeAgentRun"
                        @save="task.saveAgentRunPlan"
                        @refresh="refreshTaskRunMessage"
                        @read-saved-plan="task.readSavedAgentRunPlan"
                      />
                      <AgentStreamAnswer v-if="unifiedConversationEnabled" :events="taskRunTimelineForMessage(msg)?.events||[]"
                        :contract-revision="taskRunSnapshotForMessage(msg)?.current_contract_revision"
                        :settled="!!msg.content" />
                      <MessagePartsRenderer
                        :presentation="isHttpMode ? 'student' : undefined"
                        :compact-evidence="isHttpMode"
                        :message="messageForStudentView(msg)"
                        :session-id="agentChat.activeSessionId"
                        :is-streaming="msg.id === streamingMsgId"
                        :streaming-text="streamingContent"
                        @upgrade="applyUpgradeHint"
                        @action-plan-start="startActionPlan"
                      />
                      <MessageActions
                        v-if="msg.status === 'done' && msg.content.trim() && msg.id !== streamingMsgId"
                        :text="msg.content"
                      />
                      <div v-if="task.retryableFollowup?.assistantMessageId === msg.id" class="agent-followup-actions">
                        <span>原跟进仍待核对；继续操作会复用同一请求编号。</span>
                        <button type="button" :disabled="task.followupBusy"
                          @click="task.retryAgentRunFollowup(task.retryableFollowup.key)">用原请求继续核对</button>
                      </div>
                      <div v-if="task.retryableNewTask?.assistantMessageId === msg.id" class="agent-followup-actions">
                        <span>分类已确认是独立新任务，提交回执尚未核实。</span>
                        <button type="button" :disabled="task.busy"
                          @click="task.retryClassifiedNewTask(task.retryableNewTask.key)">用原请求核对新任务</button>
                      </div>
                      <div v-if="task.pendingFollowupConfirmation?.assistantMessageId === msg.id"
                        class="agent-followup-actions agent-followup-actions--confirm" role="group" aria-label="确认保存任务计划">
                        <span v-if="task.pendingFollowupConfirmation.saveChoice === 'confirmed'">已确认过此版本；点击后会继续用原幂等请求核对保存回执。</span>
                        <span v-else>将保存计划第 {{ task.pendingFollowupConfirmation.saveConfirmation?.plan_version }} 版、任务约束第 {{ task.pendingFollowupConfirmation.saveConfirmation?.contract_revision }} 版。</span>
                        <button type="button" :disabled="task.runControlBusy"
                          @click="task.confirmFollowupSave(task.pendingFollowupConfirmation.key)">{{ task.pendingFollowupConfirmation.saveChoice === 'confirmed' ? '继续核对保存' : '确认保存' }}</button>
                        <button v-if="task.pendingFollowupConfirmation.saveChoice !== 'confirmed'" type="button" class="agent-followup-actions__secondary"
                          @click="task.dismissFollowupSave(task.pendingFollowupConfirmation.key)">暂不保存</button>
                      </div>
                      <span v-if="msg.id === streamingMsgId" class="cursor" aria-hidden="true" />
                    </div>
                  </template>
                </Bubble>
              </div>
            </template>

            <!-- mock 思考独白 -->
            <div v-if="isThinking" class="msg msg--assistant">
              <AgentMark :size="28" class="msg__avatar--pulse" />
              <div class="msg__stack">
                <Thinking v-model="liveThinkingOpen" class="ai-thinking" status="thinking" :auto-collapse="false" :content="thinkingStreamText">
                  <template #label><span class="thought__shimmer">正在思考 · {{ thinkingElapsed }}s</span></template>
                  <template #content>
                    <p v-for="(para, pi) in thinkingStreamText.split('\n\n').filter(Boolean)" :key="`live-t-${pi}`" class="thought__p">{{ para }}</p>
                    <span class="thought__cursor" aria-hidden="true" />
                  </template>
                </Thinking>
              </div>
            </div>

            <div v-if="isProcessing&&taskCompanionEnabled" class="msg msg--assistant" role="status">
              <AgentMark :size="28"/><p>正在等待本次回复</p>
            </div>
            <!-- Legacy HTTP presentation remains available outside the staged task capability. -->
            <div v-if="isProcessing&&!taskCompanionEnabled" class="msg msg--assistant">
              <AgentMark :size="28" class="msg__avatar--pulse" />
              <div class="msg__stack">
                <div class="thought thought--live thought--open">
                  <div class="thought__toggle thought__toggle--static">
                    <span class="thought__label thought__label--live">
                      <span class="thought__shimmer">{{ processingLabel }}</span>
                    </span>
                    <span class="thought__timer">{{ thinkingElapsed }}s</span>
                  </div>
                  <p class="thought__p thought__p--plain">正在分析问题与上下文…</p>
                </div>
              </div>
            </div>
          </div>
            <RunInteractionCard v-if="unifiedConversationEnabled"
              :rows="(task.interactionsByRun[task.activeRunId]||[]).filter(row=>row.status==='pending')"
              :run="task.runControlSnapshot" :busy="task.interactionBusy" :error="task.interactionError"
              @answer="task.answerInteraction(task.activeRunId,$event)" @refresh="task.loadAgentRunTimeline(task.activeRunId)" />
            <TaskNextActions v-if="taskCompanionEnabled"/>
        </template>
          <template v-if="taskCompanionEnabled && interactionMode === 'agent'">
            <p v-if="task.runControlError && !task.runControlSnapshot && task.activeRunId
              && !messages.some(message => taskRunIdForMessage(message) === task.activeRunId)"
              class="agent-run-read-error" role="alert">
              <span>{{ task.runControlError }}</span>
              <button type="button" :disabled="task.runControlBusy" @click="refreshTaskRunMessage(task.activeRunId)">重新读取任务记录</button>
            </p>
          </template>
      </div>

      <PromptBar class="ai-composer" label="对话输入" @keydown.capture="onComposerKeydown" @keydown.esc="closeComposerMenu">
        <ConversationQueue v-if="unifiedConversationEnabled" class="ai-composer__queue" :items="task.context?.inbox||[]" :paused="task.context?.queue_paused"
            :busy="task.inboxBusy" :error="task.inboxError" @edit="(id,text)=>task.mutateInbox('edit',id,text)"
            @remove="id=>task.mutateInbox('remove',id)" @resume="task.mutateInbox('continue')" @refresh="task.refreshInbox" />
        <div class="ai-composer__context">
          <button v-if="!unifiedConversationEnabled" type="button" class="composer-mode"
            :aria-expanded="composerMenuOpen && composerMenuSection === 'mode'" aria-haspopup="menu"
            :title="currentMode?.tip" :disabled="loading || composerReadOnly" @click="openModeMenu">
            <Icon :icon="interactionMode === 'experts' ? 'lucide:users-round' : interactionMode === 'ask' ? 'lucide:message-circle' : 'lucide:sparkles'" :width="15" />
            {{ currentMode?.label }}
            <Icon icon="lucide:chevron-down" :width="13" />
          </button>
          <label v-if="unifiedConversationEnabled" class="composer-mode"><input v-model="task.planMode" type="checkbox" :disabled="task.inputAdmissionBusy || composerReadOnly" />计划模式</label>
          <span class="ai-composer__mode-hint">{{ unifiedConversationEnabled?(task.planMode?'先审阅计划，再执行':'主对话 · 按需使用能力'):currentMode?.tip }}</span>
          <span v-if="unifiedConversationEnabled&&task.conversationConnection==='reconnecting'" class="ai-composer__mode-hint" role="status">实时连接暂时中断，正在从已确认位置续读。</span>
        </div>
        <div v-if="selectedExpert" class="selected-expert">
          <Icon :icon="selectedExpert.icon" :width="15" />
          <span>{{ selectedExpert.name }}</span>
          <small>{{unifiedConversationEnabled?'仅约束本轮可用能力，不修改原话':'已写入任务说明，可继续编辑'}}</small>
          <button type="button" aria-label="移除专家视角标记" title="移除标记并返回自动处理；已编辑的文字会保留" @click="removeSelectedExpert"><Icon icon="lucide:x" :width="14" /></button>
        </div>
        <Attachments
          v-if="attachmentCards.length"
          class="ai-attachments"
          :items="attachmentCards"
          overflow="scrollX"
          :hide-upload="true"
          @delete-card="onAttachmentDelete"
        >
          <template #file-list>
            <div v-for="file in attachments" :key="file.id" class="ai-file-transfer">
              <FilesCard :name="file.name" :file-size="file.size" :status="file.status==='error'?'error':undefined" :error-tip="file.error"
                :description="file.status==='reading'?'正在上传或解析':undefined" />
              <button type="button" class="ai-file-transfer__remove" :aria-label="`取消选择附件：${file.name}`"
                title="仅取消本次选择，不删除文件" @click.stop="removeAttachment(file.id)">
                <Icon icon="lucide:x" :width="14" />
              </button>
              <button v-if="taskCompanionEnabled&&file.status==='error'" type="button" class="ai-file-transfer__verify"
                @click="task.restore()">核对附件选择</button>
              <i v-if="file.status==='reading'" class="ai-file-transfer__spinner" role="status" aria-label="正在上传或解析附件"/>
            </div>
          </template>
        </Attachments>

        <div v-if="mentionOpen" class="composer-mention-menu" role="listbox" aria-label="可指定的能力和资料">
          <p class="composer-mention-menu__heading">指定本轮能力或已关联资料</p>
          <button
            v-for="(option, index) in composerMentionOptions"
            :key="option.key"
            type="button"
            role="option"
            :aria-selected="index === mentionActiveIndex"
            :class="{ 'is-active': index === mentionActiveIndex }"
            @mousedown.prevent
            @click="selectComposerMention(option)"
          >
            <Icon :icon="option.kind === 'capability' ? 'lucide:sparkles' : 'lucide:file-text'" :width="15" />
            <span class="composer-mention-menu__copy"><strong>{{ option.label }}</strong><small>{{ option.detail }}</small></span>
            <span v-if="option.kind === 'capability'" class="composer-mention-menu__kind">能力</span>
          </button>
          <p v-if="!composerMentionOptions.length" class="composer-mention-menu__empty">目前没有匹配的可用能力或已关联资料。</p>
        </div>
        <div class="ai-composer__box" :class="{ 'is-disabled': composerReadOnly }" :aria-busy="composerBusy || sessionRestorePending">
          <p v-if="sessionRestorePending" class="ai-task-reference" role="status">{{ sessionTransitionLabel }}</p>
          <p v-if="sessionStartError" class="ai-task-reference" role="alert">{{ sessionStartError }}</p>
          <p v-if="routeReferenceSessionMismatch" class="ai-task-reference" role="status">这份待发送引用仍属于原会话；请切回该会话提交，或重新从资料页发起引用。</p>
          <p v-else-if="pendingTaskRef" class="ai-task-reference">已关联这次简历核对，发送后会重新检查可读取的资料。</p>
          <p v-if="taskRefError" class="ai-task-reference">任务引用不可用：{{ taskRefError }}</p>
          <p v-if="pendingResourceUri && !routeReferenceSessionMismatch" class="ai-task-reference">已关联：{{ pendingResourceLabel }}。发送后会核对这份资料的当前版本。</p>
          <p v-if="resourceRefError" class="ai-task-reference">业务资料引用不可用：{{ resourceRefError }}</p>
          <XSender
            ref="composerInputRef"
            class="ai-composer__sender"
            variant="updown"
            submit-type="enter"
            :placeholder="composerPlaceholder"
            :disabled="composerReadOnly"
            :loading="composerBusy"
            :auto-focus="false"
            @change="onSenderChange"
            @submit="onSenderSubmit"
            @paste-file="onPastedFiles"
          >
            <template #prefix>
              <div class="ai-composer__actions">
              <input
                ref="fileInputRef"
                type="file"
                class="ai-composer__file"
                multiple
                accept=".txt,.md,.json,.csv,.pdf,.doc,.docx,.xlsx,.pptx,.png,.jpg,.jpeg,.webp"
                @change="onFilesSelected"
              >
              <button type="button" class="icon-btn icon-btn--plus" title="添加到任务" aria-label="添加到任务" :aria-expanded="composerMenuOpen" :disabled="loading || composerReadOnly" @click="toggleComposerMenu">
                <Icon :icon="composerMenuOpen ? 'lucide:x' : 'lucide:plus'" :width="18" />
              </button>
              <button type="button" class="icon-btn" title="上传附件" aria-label="上传附件" :disabled="(loading && !unifiedConversationEnabled) || composerReadOnly || task.inputAdmissionBusy || attachmentsBusy" @click="openFilePicker"><Icon icon="lucide:paperclip" :width="16" /></button>
              <button
                type="button"
                class="icon-btn"
                :class="{ 'is-active': speechListening }"
                :disabled="loading || composerReadOnly || !speechSupported"
                :title="speechSupported ? (speechListening ? '停止语音' : '语音输入') : '当前浏览器不支持语音输入'"
                @click="toggleSpeech()"
              >
                <Icon :icon="speechListening ? 'lucide:mic-off' : 'lucide:mic'" :width="16" />
              </button>
              <span v-if="speechError" class="ai-composer__speech-err">{{ speechError }}</span>
              </div>
            </template>
            <template #action-list>
              <div class="ai-composer__right">
              <button v-if="currentTurnCanStop" type="button" class="icon-btn"
                :disabled="task.inboxBusy||task.runControlSnapshot?.cancel_requested" aria-label="停止当前回合，保留排队消息"
                @click="task.mutateInbox('stop')"><Icon icon="lucide:square" :width="16" /></button>
              <button
                type="button"
                class="send-btn"
                :disabled="(!inputMessage.trim() && !readyFileIds().length && !pendingTaskRef && !pendingResourceUri) || composerBusy || composerReadOnly || attachmentsBusy"
                :aria-label="composerBusy ? '正在发送' : '发送'"
                @click="onSenderSubmit"
              >
                <Icon :icon="composerBusy ? 'lucide:loader-circle' : 'lucide:arrow-up'" :class="{ 'send-btn__spinner': composerBusy }" :width="18" />
              </button>
              </div>
            </template>
          </XSender>
        </div>
        <div class="ai-composer__hint">
          <span v-if="composerBusy" role="status">{{ composerReadOnly ? '正在发送，请稍候' : '正在处理，可以先写下一条消息' }}</span>
          <span v-else>Enter 发送 · Shift + Enter 换行</span>
        </div>
        <button v-if="composerMenuOpen" type="button" class="composer-menu-backdrop" aria-label="关闭添加菜单" @click="closeComposerMenu" />
        <div v-if="composerMenuOpen" class="composer-menu" :class="{ 'composer-menu--wide': composerMenuSection === 'experts', 'composer-menu--mode': composerMenuSection === 'mode' }">
          <template v-if="composerMenuSection === 'main'">
            <span class="composer-menu__label">添加到任务</span>
            <button type="button" @click="closeComposerMenu(); openFilePicker()"><Icon icon="lucide:paperclip" :width="16" />添加文件</button>
            <button v-if="!unifiedConversationEnabled" type="button" @click="openModeMenu"><Icon icon="lucide:sparkles" :width="16" />切换模式<Icon class="composer-menu__chevron" icon="lucide:chevron-right" :width="14" /></button>
            <button type="button" @click="composerMenuSection = 'experts'"><Icon icon="lucide:users-round" :width="16" />选择专家<Icon class="composer-menu__chevron" icon="lucide:chevron-right" :width="14" /></button>
          </template>
          <template v-else-if="composerMenuSection === 'mode'">
            <button type="button" class="composer-menu__back" @click="composerMenuSection = 'main'"><Icon icon="lucide:arrow-left" :width="15" />模式</button>
            <div ref="modeMenuRef" role="menu" aria-label="对话模式" @keydown="onModeMenuKeydown">
            <button v-for="opt in modeOptions" :key="opt.id" type="button" role="menuitemradio" :aria-checked="interactionMode === opt.id" :disabled="loading || composerReadOnly" class="composer-menu__mode-option" @click="chooseInteractionMode(opt.id)"><Icon icon="lucide:check" :width="14" :class="{ 'is-hidden': interactionMode !== opt.id }" /><span><strong>{{ opt.label }}</strong><small>{{ opt.tip }}</small></span></button>
            </div>
          </template>
          <template v-else>
            <button type="button" class="composer-menu__back" @click="composerMenuSection = 'main'"><Icon icon="lucide:arrow-left" :width="15" />选择专家</button>
            <label class="composer-menu__search"><Icon icon="lucide:search" :width="15" /><input v-model="expertSearch" type="search" aria-label="搜索专家" placeholder="搜索专家" /></label>
            <div class="composer-menu__results"><button v-for="expert in quickExperts" :key="expert.id" type="button" @click="chooseExpert(expert)"><Icon :icon="expert.icon" :width="17" />{{ expert.name }}<small>{{ expert.byline }}</small></button><p v-if="!quickExperts.length">没有匹配的专家</p></div>
            <button v-if="!unifiedConversationEnabled" type="button" class="composer-menu__all" @click="openExpertDirectory"><Icon icon="lucide:arrow-up-right" :width="15" />浏览全部专家</button>
          </template>
        </div>
      </PromptBar>
      </template>
      </div>
      <AgentArtifactPanel v-if="activeArtifact" :artifact="activeArtifact" @close="closeArtifactPanel()" />
    </div>
    <SelectionActionToolbar
      v-if="selectionToolbar"
      :left="selectionToolbar.left"
      :top="selectionToolbar.top"
      :selected-text="selectionToolbar.text"
      @action="prepareSelectionPrompt"
      @dismiss="closeSelectionToolbar"
    />
  </div>
</template>

<style scoped>
.ai-file-transfer{position:relative;display:inline-flex;margin-right:10px}
.ai-composer__queue{max-width:720px;margin:0 auto 10px}
.reasoning-load{font:inherit;font-size:12px;background:transparent;border:0;padding:6px 0;color:var(--color-text-muted);cursor:pointer;text-align:left}
.ai-file-transfer__remove{position:absolute;right:0;top:0;display:grid;place-items:center;min-width:36px;min-height:36px;border:1px solid var(--color-border);border-radius:50%;background:var(--color-surface);color:var(--color-text);cursor:pointer;z-index:1;touch-action:manipulation}
.ai-file-transfer__remove:focus-visible{outline:2px solid var(--color-primary);outline-offset:2px}
.ai-file-transfer__verify{display:block;font:inherit;font-size:12px;border:0;background:transparent;color:var(--color-text-muted);padding:6px;cursor:pointer}
@media(pointer:coarse){.ai-file-transfer__remove{min-width:44px;min-height:44px}}
.ai-file-transfer__spinner{position:absolute;left:9px;top:8px;width:15px;height:15px;border:2px solid var(--color-primary,#b46849);border-right-color:transparent;border-radius:50%;animation:ai-file-transfer 1s linear infinite;background:var(--color-surface,#fffdf8)}
@keyframes ai-file-transfer{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.ai-file-transfer__spinner{animation:none}}
.ai-page {
  height: 100vh;
  height: 100dvh;
  padding: 0 !important;
}

.ai-shell {
  position: relative;
  display: flex;
  flex-direction: column;
  height: 100%;
  background: var(--color-background);
}

.ai-shell--with-rail {
  flex-direction: row;
  align-items: stretch;
}

.ai-shell--with-artifact {
  flex-direction: row;
  align-items: stretch;
}

.ai-rail {
  width: 248px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  border-right: 1px solid var(--color-border);
  background: var(--chat-rail-bg);
  min-height: 0;
}

.ai-rail__brand { display: flex; align-items: center; gap: 9px; width: 100%; padding: 17px 15px 11px; border: 0; background: transparent; color: var(--color-text); text-align: left; cursor: pointer; }
.ai-rail__brand > span:nth-child(2) { display: flex; flex: 1; flex-direction: column; gap: 2px; min-width: 0; }
.ai-rail__brand strong { font-size: 13px; font-weight: 700; }
.ai-rail__brand small { font-size: 10px; color: var(--color-text-muted); }
.ai-rail__brand > svg { color: var(--color-text-muted); }
.ai-rail__brand:hover strong { color: var(--color-primary); }

.ai-rail__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 12px 10px;
}

.ai-rail__nav { display: grid; gap: 3px; padding: 5px 9px 16px; border-bottom: 1px solid var(--color-border); }
.ai-rail__nav button { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 11px; border: 0; border-radius: 9px; background: transparent; color: var(--color-text-muted); text-align: left; font: inherit; font-size: 12px; cursor: pointer; }
.ai-rail__nav button:hover, .ai-rail__nav button.is-active { background: color-mix(in srgb, var(--color-primary) 9%, var(--color-surface)); color: var(--color-text); }
.ai-rail__nav button.is-active { font-weight: 700; }
.ai-rail__nav button:disabled { opacity: .5; cursor: not-allowed; }
.ai-rail__section-label { padding: 17px 17px 5px; color: var(--color-text-muted); font-size: 10px; font-weight: 700; letter-spacing: .07em; }

.ai-rail__search {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 8px 12px 4px;
  padding: 8px 9px;
  border: 1px solid var(--color-border);
  border-radius: 9px;
  background: var(--color-surface);
  color: var(--color-text-muted);
}
.ai-rail__search:focus-within { border-color: var(--color-primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 12%, transparent); }
.ai-rail__search input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: var(--color-text); font: inherit; font-size: 12px; }
.ai-rail__search input::placeholder { color: var(--color-text-muted); }
.ai-rail__search > button { display: grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 6px; background: transparent; color: var(--color-text-muted); cursor: pointer; }
.ai-rail__search > button:hover { background: var(--chat-rail-bg); color: var(--color-text); }
.ai-rail__search > button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 1px; }

.ai-rail__new {
  flex: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 13px;
  cursor: pointer;
}

.ai-rail__new:hover:not(:disabled) {
  border-color: var(--color-border-strong);
}

.ai-rail__new:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}

.ai-rail__collapse {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}

.ai-rail__collapse:hover {
  color: var(--color-text);
  background: var(--color-surface);
}

.ai-rail__list {
  flex: 1;
  overflow: auto;
  padding: 4px 8px 16px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 0;
}

.ai-rail__conversations { width: 100%; min-height: 0; box-shadow: none; }
.ai-rail__conversations :deep(.elx-conversations-item) { width: calc(100% - 8px); box-sizing: border-box; }
.ai-rail__conversations :deep(.elx-conversations-item__content) { height: auto; min-height: 30px; }
.ai-rail__conversations :deep(.elx-conversations-item__label-container) { min-width: 0; }
.ai-rail__conversations :deep(.elx-conversations-item__menu) { color: var(--color-text-muted); }

.ai-rail__item {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 2px 4px;
  border: 1px solid transparent;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  text-align: left;
}

.ai-rail__open {
  flex: 1;
  min-width: 0;
  display: flex;
  padding: 8px 6px;
  border: 0;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}

.ai-rail__open:disabled { cursor: not-allowed; }
.ai-rail__open:focus-visible,
.ai-rail__delete:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }

.ai-rail-backdrop { display: none; }

.ai-rail__item:hover {
  background: var(--color-surface);
}

.ai-rail__item.is-active {
  background: color-mix(in srgb, var(--color-primary) 10%, var(--color-surface));
  border-color: color-mix(in srgb, var(--color-primary) 22%, var(--color-border));
}

.ai-rail__item-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.ai-rail__title {
  font-size: 13px;
  line-height: 1.35;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-rail__time {
  font-size: 11px;
  color: var(--color-text-muted);
}

.ai-rail__delete {
  opacity: 0;
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  flex-shrink: 0;
}

.ai-rail__item:hover .ai-rail__delete,
.ai-rail__item.is-active .ai-rail__delete,
.ai-rail__delete:focus-visible {
  opacity: 1;
}

.ai-rail__delete:hover {
  color: var(--color-danger, #b42318);
  background: color-mix(in srgb, #b42318 8%, transparent);
}

.ai-rail__empty {
  margin: 18px 8px;
  font-size: 12px;
  color: var(--color-text-muted);
}

.ai-session-error {
  margin: 8px 12px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, #b42318 35%, var(--color-border));
  border-radius: 8px;
  background: color-mix(in srgb, #b42318 5%, var(--color-surface));
  color: var(--color-text);
  font-size: 12px;
  line-height: 1.5;
}

.ai-session-error button {
  display: block;
  margin-top: 6px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  font-weight: 650;
  cursor: pointer;
}

.ai-task-reference { margin: 0; padding: 8px 12px; color: var(--color-text-muted); font-size: 12px; line-height: 1.5; }

.ai-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  position: relative;
  isolation: isolate;
  background: var(--color-surface);
}

.ai-topbar {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 12px;
  padding: 14px 24px;
  width: 100%;
  border-bottom: 1px solid var(--color-border);
  background: var(--color-surface);
  box-sizing: border-box;
  min-height: 12px;
}

.ai-topbar--chat {
  min-height: 52px;
}
.ai-topbar__home { display: none; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 7px; background: transparent; color: var(--color-text-muted); cursor: pointer; }
.ai-topbar__home:hover { background: var(--chat-rail-bg); color: var(--color-text); }

.ai-topbar__identity { display: flex; align-items: center; gap: 9px; }
.ai-topbar__identity-copy { display: flex; flex-direction: column; gap: 2px; }
.ai-topbar__identity strong { font-size: 13px; color: var(--color-text); }
.ai-topbar__identity span { font-size: 11px; color: var(--color-text-muted); }
.ai-topbar__spacer {
  flex: 1;
}

.ai-topbar__reset {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 7px 12px;
  border: 1px solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text-muted);
  font-size: 12.5px;
  cursor: pointer;
  transition: color 160ms, border-color 160ms, background 160ms;
}

.ai-topbar__reset:hover {
  color: var(--color-text);
  border-color: var(--color-border-strong);
  background: var(--color-surface);
}
.ai-topbar__reset--new { display: none; }

.ai-messages {
  flex: 1;
  overflow-y: auto;
  padding: 12px 20px 28px;
  scroll-behavior: smooth;
}

.ai-messages--empty {
  display: flex;
  align-items: center;
  justify-content: center;
}
.ai-messages--session-state { display: flex; align-items: center; justify-content: center; }
.ai-session-state {
  display: flex;
  align-items: center;
  gap: 10px;
  width: min(520px, calc(100% - 32px));
  box-sizing: border-box;
  margin: auto;
  padding: 14px 16px;
  border: 1px solid var(--color-border, #e7e3dc);
  border-radius: 12px;
  background: var(--color-surface, #fff);
  color: var(--color-text-muted, #776e62);
  font-size: 13px;
  line-height: 1.5;
}
.ai-session-state__spinner {
  width: 15px;
  height: 15px;
  flex: 0 0 15px;
  border: 1.7px solid color-mix(in srgb, var(--color-primary, #bb664b) 24%, transparent);
  border-top-color: var(--color-primary, #bb664b);
  border-radius: 50%;
  animation: ai-session-restore-spin 850ms linear infinite;
}
.ai-session-state--error { align-items: flex-start; color: var(--color-danger, #9a4336); }
.ai-session-state--error > :first-child { flex: 0 0 auto; margin-top: 1px; }
.ai-session-state__copy { min-width: 0; flex: 1; color: var(--color-text, #34312c); }
.ai-session-state__copy strong { display: block; font-size: 13px; font-weight: 600; }
.ai-session-state__copy p { margin: 4px 0 0; color: var(--color-text-secondary, #776e62); font-size: 12px; overflow-wrap: anywhere; }
.ai-session-state__copy small { display: block; margin-top: 4px; color: var(--color-text-muted, #89837b); font-size: 11px; }
.ai-session-state--error button { flex: 0 0 auto; align-self: center; border: 1px solid var(--color-border, #e7e3dc); border-radius: 7px; padding: 6px 10px; background: var(--color-surface, #fff); color: var(--color-text, #34312c); font: inherit; font-size: 12px; cursor: pointer; }
.ai-session-state--error button:focus-visible { outline: 2px solid var(--color-primary, #bb664b); outline-offset: 2px; }
@keyframes ai-session-restore-spin { to { transform: rotate(360deg); } }

.ai-main--empty { overflow: hidden; }
.ai-main--empty .ai-message-area { flex: 1 1 auto; min-height: 0; margin-top: 0; }
.ai-main--empty .ai-messages { position: absolute; inset: 52px 0 0; display: block; min-height: 0; overflow-y: auto; width: 100%; padding: 0; box-sizing: border-box; }
.ai-main--empty .ai-composer { position: absolute; z-index: 2; top: calc(50% + 106px); left: 0; right: 0; width: 100%; margin: 0; padding: 12px 20px 16px; background: transparent; box-sizing: border-box; transform: translateY(-50%); }
.ai-main--empty .ai-composer__box { max-width: 720px; }
.ai-main--empty .ai-composer__input { min-height: 94px; }

.welcome {
  position: absolute;
  top: calc(50% - 132px);
  left: 50%;
  width: min(720px, 100%);
  margin: 0;
  text-align: center;
  padding: 0 4px;
  transform: translate(-50%, -50%);
}
.welcome__companion { width: clamp(92px, 17vw, 138px); margin: 0 auto -4px; }

.welcome__component { display: block; text-align: center; padding: 0; }
.welcome__component :deep(.elx-welcome__header) { justify-content: center; }
.welcome__component :deep(.elx-welcome__title) { font: 600 28px/1.3 var(--font-ui); letter-spacing: -0.03em; }
.welcome__component :deep(.elx-welcome__description) { margin-top: 7px; font-size: 14.5px; line-height: 1.55; }
.welcome__prompts :deep(.elx-prompts__items) { gap: 8px; justify-content: center; overflow: visible; }
.welcome__prompts :deep(.elx-prompts__item) { height: auto; min-height: 34px; padding: 7px 12px; }
.welcome__prompts :deep(.elx-prompts__item-content-container) { flex-direction: row; align-items: center; gap: 6px; }
.welcome__prompts :deep(.elx-prompts__item-label) { color: var(--color-text-muted); font: 500 11px/1.4 var(--font-ui); }
.welcome__prompts :deep(.elx-prompts__item-icon) { color: var(--color-text-muted); }
.welcome__prompts :deep(.elx-prompts__item:last-child .elx-prompts__item-label),
.welcome__prompts :deep(.elx-prompts__item:last-child .elx-prompts__item-icon) { color: var(--color-primary); }
.welcome__prompts :deep(.elx-prompts__item:hover .elx-prompts__item-label) { color: var(--color-text); }

.welcome__shortcuts { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; margin: 25px auto 18px; }
.welcome__shortcut { display: inline-flex; align-items: center; gap: 5px; padding: 8px 12px; border: 1px solid var(--color-border); border-radius: var(--radius-pill); background: var(--color-surface); color: var(--color-text-muted); font: inherit; font-size: 11px; cursor: pointer; }
.welcome__shortcut:hover { border-color: var(--color-primary); color: var(--color-text); }
.welcome__shortcut--expert { color: var(--color-primary); border-color: color-mix(in srgb, var(--color-primary) 30%, var(--color-border)); }

.welcome__title {
  margin: 0;
  font-size: 26px;
  font-weight: 600;
  letter-spacing: -0.03em;
  color: var(--color-text);
  text-wrap: pretty;
  font-family: var(--font-ui);
}

.welcome__sub {
  margin: 12px 0 0;
  font-size: 14.5px;
  line-height: 1.55;
  color: var(--color-text-muted);
}

.msg-list {
  max-width: 720px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 28px;
  padding: 8px 0 16px;
}

.msg {
  animation: fadein 260ms ease-out;
}

@keyframes fadein {
  from { opacity: 0; transform: translateY(5px); }
  to   { opacity: 1; transform: translateY(0); }
}

.msg--user {
  display: flex;
  justify-content: flex-end;
}

.msg__user-col {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
  max-width: min(72%, 480px);
}

.msg__atts {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}

.msg__att {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 5px 10px;
  border-radius: var(--radius-md);
  background: var(--color-surface);
  border: 1px solid var(--color-border);
  font-size: 12px;
  color: var(--color-text-muted);
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-bubble--user {
  --elx-bubble-bg: var(--chat-user-bg);
  --elx-bubble-text-color: var(--color-text);
  --elx-bubble-radius: var(--radius-card);
  --elx-bubble-padding-x: 16px;
  --elx-bubble-padding-y: 10px;
}
.ai-bubble--user :deep(.elx-bubble__content) {
  border: 1px solid var(--chat-user-border);
}
.msg__bubble-text { font-size: 15px; line-height: 1.55; white-space: pre-wrap; }
.msg.msg--assistant-bubble { display: block; }
.ai-bubble--assistant { width: 100%; }
.ai-bubble--assistant :deep(.elx-bubble__content-wrapper) { width: 100%; }
.ai-bubble--assistant :deep(.elx-bubble__content) { width: 100%; min-height: 0; }
.ai-bubble--assistant .msg__stack { width: 100%; }

.msg--assistant {
  display: grid;
  grid-template-columns: 28px minmax(0, 1fr);
  gap: 14px;
  align-items: start;
}

.msg__avatar--pulse {
  animation: pulse-soft 1.4s ease-in-out infinite;
}

@keyframes pulse-soft {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.55; }
}

.msg__stack {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 2px;
}

.msg__body {
  font-size: 15px;
  line-height: 1.75;
  color: var(--color-text);
  word-break: break-word;
  text-wrap: pretty;
  letter-spacing: -0.01em;
}

.msg__body :deep(.md-p) { margin: 0 0 0.85em; }
.msg__body :deep(.md-p:last-child) { margin-bottom: 0; }
.msg__body :deep(.md-h) {
  margin: 1.1em 0 0.45em;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--color-text);
  line-height: 1.35;
}
.msg__body :deep(.md-h1) { font-size: 1.2em; }
.msg__body :deep(.md-h2) { font-size: 1.1em; }
.msg__body :deep(.md-h3) { font-size: 1.02em; }
.msg__body :deep(.md-ul),
.msg__body :deep(.md-ol) {
  margin: 0.35em 0 0.9em;
  padding-left: 1.25em;
}
.msg__body :deep(.md-li) { margin: 0.28em 0; }
.msg__body :deep(.md-li::marker) { color: var(--color-text-subtle); }
.msg__body :deep(.md-quote) {
  margin: 0.55em 0 0.95em;
  padding: 0.35em 0 0.35em 0.9em;
  border-left: 2px solid color-mix(in srgb, var(--color-primary) 40%, var(--color-border));
  color: var(--color-text-muted);
}
.msg__body :deep(.md-pre) {
  margin: 0.55em 0 1em;
  padding: 12px 14px;
  border-radius: var(--radius-md);
  background: var(--ink-900);
  color: var(--parchment-100);
  overflow-x: auto;
  border: 1px solid var(--ink-700);
}
.msg__body :deep(.md-codeblock) {
  font-family: var(--font-mono), monospace;
  font-size: 12.5px;
  line-height: 1.6;
  white-space: pre;
}
.msg__body :deep(.md-code) {
  padding: 1px 5px;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--color-surface) 70%, var(--parchment-300));
  font-family: var(--font-mono), monospace;
  font-size: 0.9em;
}
.msg__body :deep(strong) { font-weight: 600; }
.msg__body :deep(.md-hr) {
  border: none;
  border-top: 1px solid var(--color-border);
  margin: 1em 0;
}
.msg__body :deep(.md-link) {
  color: var(--color-secondary);
  text-decoration: underline;
  text-underline-offset: 2px;
}

.cursor {
  display: inline-block;
  width: 2px;
  height: 1em;
  margin-left: 2px;
  vertical-align: text-bottom;
  background: var(--color-text);
  animation: blink 1s step-end infinite;
}

@keyframes blink {
  50% { opacity: 0; }
}

.thought {
  margin: 0;
  max-width: 40rem;
}

.thought__toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 0;
  border: none;
  background: transparent;
  color: var(--color-text-muted);
  font-size: 13px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  user-select: none;
}

.thought__toggle--static {
  cursor: default;
}

.thought__toggle:hover {
  color: var(--color-text);
}

.thought__chevron {
  flex-shrink: 0;
  opacity: 0.7;
  transition: transform 180ms ease;
}

.thought--open .thought__chevron {
  transform: rotate(90deg);
}

.thought__label--live {
  display: inline-flex;
  align-items: center;
}

.thought__shimmer {
  background: linear-gradient(
    90deg,
    var(--color-text-muted) 0%,
    var(--color-text) 45%,
    var(--color-text-muted) 90%
  );
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  animation: thought-shimmer 1.8s ease-in-out infinite;
}

@keyframes thought-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}

.thought__timer {
  margin-left: 8px;
  font-size: 12px;
  font-weight: 400;
  font-variant-numeric: tabular-nums;
  color: var(--color-text-subtle);
}

.thought__body {
  margin-top: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-md);
  background: color-mix(in srgb, var(--parchment-300) 40%, var(--color-surface));
  animation: fadein 180ms ease-out;
}

.thought__p {
  margin: 0 0 0.65em;
  font-size: 13px;
  line-height: 1.65;
  color: var(--color-text-muted);
  font-style: normal;
  text-wrap: pretty;
}

.thought__p--plain {
  margin-top: 6px;
  padding: 0;
  font-style: normal;
}

.thought__p:last-child { margin-bottom: 0; }

.thought--live .thought__body {
  max-height: 200px;
  overflow: hidden;
  mask-image: linear-gradient(to bottom, #000 70%, transparent 100%);
}

.thought__cursor {
  display: inline-block;
  width: 0.4em;
  height: 0.85em;
  margin-left: 1px;
  vertical-align: text-bottom;
  background: var(--color-text-subtle);
  animation: blink 1s step-end infinite;
}

.tool-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.tool-card {
  padding: 10px 12px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
}

.tool-card__head {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--color-text-muted);
}

.tool-card__name {
  font-size: 12px;
  color: var(--color-text);
  font-family: var(--font-mono), monospace;
}

.tool-card__status {
  margin-left: auto;
  font-size: 11px;
  color: var(--bamboo-green);
}

.tool-card--error .tool-card__status { color: var(--color-primary); }
.tool-card--running .tool-card__status { color: var(--color-secondary); }

.tool-card__summary {
  margin: 5px 0 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--color-text-muted);
}

.tool-card__task {
  margin-top: 4px;
  font-size: 11px;
  font-family: 'Cascadia Code', 'Menlo', 'Consolas', monospace;
  color: var(--color-text-subtle);
}

.tool-card__args-toggle {
  margin-top: 6px;
  padding: 0;
  border: none;
  background: none;
  font-size: 11.5px;
  color: var(--color-secondary);
  cursor: pointer;
}

.tool-card__args {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}

.tool-card__arg {
  padding: 2px 7px;
  border-radius: 4px;
  background: color-mix(in srgb, var(--parchment-300) 55%, transparent);
  font-size: 11px;
  color: var(--color-text-muted);
  font-family: 'Cascadia Code', 'Menlo', 'Consolas', monospace;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tool-card__preview {
  margin: 8px 0 0;
  padding: 8px 10px;
  border-radius: var(--radius-md);
  background: var(--ink-900);
  color: var(--parchment-100);
  font-size: 11.5px;
  line-height: 1.5;
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-word;
}

.attach-row {
  max-width: 720px;
  margin: 0 auto 8px;
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.attach-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 6px 10px;
  border-radius: var(--radius-md);
  border: 1px solid var(--color-border);
  background: var(--color-surface);
  font-size: 12px;
  color: var(--color-text-muted);
}

.attach-chip--reading { opacity: 0.75; }
.attach-chip--error {
  border-color: color-mix(in srgb, var(--color-primary) 35%, var(--color-border));
  color: var(--color-primary);
}

.attach-chip__name {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--color-text);
}

.attach-chip__err {
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.attach-chip__x {
  display: grid;
  place-items: center;
  border: none;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0;
}

.role-select {
  margin-top: 8px;
}

.role-select__dropdown {
  width: 100%;
  max-width: 300px;
  padding: 6px 12px;
  border: 1px solid var(--color-border, #dcdfe6);
  border-radius: var(--radius-md, 8px);
  background: var(--color-surface, #fff);
  font-size: 13px;
  color: var(--color-text-primary, #303133);
  cursor: pointer;
  outline: none;
  transition: border-color 0.2s;
}

.role-select__dropdown:hover {
  border-color: var(--color-primary, #409eff);
}

.role-select__dropdown:focus {
  border-color: var(--color-primary, #409eff);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--color-primary) 20%, transparent);
}

.upgrade-hint {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: var(--radius-md, 8px);
  background: color-mix(in srgb, var(--color-primary) 8%, var(--color-surface));
  border: 1px solid color-mix(in srgb, var(--color-primary) 22%, var(--color-border));
  font-size: 13px;
}

.upgrade-hint__text {
  flex: 1;
  min-width: 160px;
  color: var(--color-text-muted, #556);
  line-height: 1.45;
}

.upgrade-hint__btn {
  border: none;
  border-radius: 999px;
  padding: 6px 12px;
  font: inherit;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  background: var(--color-primary);
  color: #fff;
}

.ai-composer {
  position: relative;
  z-index: 1;
  padding: 12px 20px 10px;
  background: var(--color-surface);
}

.ai-composer__context { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; max-width: 720px; min-height: 36px; margin: 0 auto 6px; }
.ai-composer__mode-hint { flex: 1 1 180px; min-width: 0; color: var(--color-text-muted); font-size: 12px; line-height: 1.5; }
.ai-composer__hint { max-width: 720px; margin: 8px auto 0; min-height: 18px; color: var(--color-text-muted); font-size: 12px; line-height: 1.5; text-align: center; }

.selected-expert { display: flex; align-items: center; gap: 7px; max-width: 720px; margin: 0 auto 9px; color: var(--color-primary); font-size: 12px; font-weight: 700; }
.selected-expert small { color: var(--color-text-muted); font-size: 10px; font-weight: 400; }
.selected-expert button { display: grid; place-items: center; width: 23px; height: 23px; border: 0; border-radius: 5px; background: transparent; color: var(--color-text-muted); cursor: pointer; }
.selected-expert button:hover { background: var(--chat-rail-bg); }
.icon-btn--plus { border-radius: 50%; background: var(--chat-rail-bg); color: var(--color-text); }
.composer-menu-backdrop { position: fixed; inset: 0; z-index: 9; border: 0; background: transparent; cursor: default; }
.composer-menu { position: absolute; z-index: 10; left: max(20px, calc(50% - 470px)); bottom: 80px; width: min(245px, calc(100vw - 34px)); max-height: min(380px, calc(100dvh - 110px)); overflow-y: auto; padding: 7px; border: 1px solid var(--color-border); border-radius: 13px; background: var(--color-surface); box-shadow: var(--shadow-lg); transform-origin: bottom left; animation: composer-menu-in 160ms cubic-bezier(.2,.7,.25,1) both; }
.composer-mention-menu { position: absolute; z-index: 12; left: max(20px, calc(50% - 360px)); bottom: 78px; width: min(320px, calc(100vw - 34px)); max-height: min(320px, calc(100dvh - 130px)); overflow-y: auto; padding: 6px; border: 1px solid color-mix(in srgb, var(--color-border) 80%, var(--color-text) 20%); border-radius: 12px; background: var(--color-surface); box-shadow: var(--shadow-lg); transform-origin: bottom left; animation: composer-menu-in 160ms cubic-bezier(.2,.7,.25,1) both; }
.composer-mention-menu__heading { margin: 0; padding: 7px 9px 6px; color: var(--color-text-muted); font-size: 10px; font-weight: 700; letter-spacing: .06em; }
.composer-mention-menu button { display: flex; width: 100%; min-height: 40px; align-items: center; gap: 9px; padding: 6px 9px; border: 0; border-radius: 8px; background: transparent; color: var(--color-text); text-align: left; font: inherit; cursor: pointer; }
.composer-mention-menu button:hover, .composer-mention-menu button.is-active { background: var(--chat-rail-bg); }
.composer-mention-menu button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.composer-mention-menu button > svg { flex: 0 0 auto; color: var(--color-text-muted); }
.composer-mention-menu__copy { display: flex; min-width: 0; flex: 1; flex-direction: column; gap: 1px; }
.composer-mention-menu__copy strong { overflow: hidden; font-size: 12px; font-weight: 550; text-overflow: ellipsis; white-space: nowrap; }
.composer-mention-menu__copy small { overflow: hidden; color: var(--color-text-muted); font-size: 10.5px; text-overflow: ellipsis; white-space: nowrap; }
.composer-mention-menu__kind { flex: 0 0 auto; color: var(--color-text-muted); font-size: 10px; }
.composer-mention-menu__empty { margin: 4px 8px 7px; color: var(--color-text-muted); font-size: 11px; line-height: 1.5; }
.composer-menu--wide { width: min(305px, calc(100vw - 34px)); }
.composer-menu--mode { bottom: calc(100% - 8px); width: min(300px, calc(100vw - 34px)); }
.composer-menu__label { display: block; padding: 7px 9px 6px; color: var(--color-text-muted); font-size: 10px; font-weight: 700; letter-spacing: .08em; }
.composer-menu button { display: flex; width: 100%; align-items: center; gap: 9px; padding: 9px 10px; border: 0; border-radius: 7px; background: transparent; color: var(--color-text); text-align: left; font: inherit; font-size: 12px; cursor: pointer; }
.composer-menu button:hover { background: var(--chat-rail-bg); }
.composer-menu button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: -2px; }
.composer-menu button[aria-checked='true'] { background: var(--chat-rail-bg); }
.composer-menu button small { margin-left: auto; color: var(--color-text-muted); font-size: 10px; white-space: nowrap; }
.composer-menu .composer-menu__mode-option { align-items: flex-start; }
.composer-menu__mode-option > svg { flex: none; margin-top: 2px; }
.composer-menu__mode-option span { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.composer-menu__mode-option strong { font-size: 12px; font-weight: 600; }
.composer-menu .composer-menu__mode-option small { margin: 0; white-space: normal; line-height: 1.4; }
.composer-menu__chevron { margin-left: auto; }
.composer-menu__back { font-weight: 700 !important; border-bottom: 1px solid var(--color-border) !important; border-radius: 0 !important; margin-bottom: 5px; }
.composer-menu .is-hidden { visibility: hidden; }
.composer-menu__search { display: flex; align-items: center; gap: 6px; margin: 7px 4px; padding: 8px; border: 1px solid var(--color-border); border-radius: 7px; color: var(--color-text-muted); }
.composer-menu__search input { width: 100%; border: 0; outline: none; background: transparent; color: var(--color-text); font: inherit; font-size: 11px; }
.composer-menu__results { max-height: 265px; overflow-y: auto; }
.composer-menu__results p { padding: 12px; color: var(--color-text-muted); font-size: 11px; }
.composer-menu .composer-menu__all { margin-top: 5px; border-top: 1px solid var(--color-border); border-radius: 0; color: var(--color-primary); }

.ai-composer__box {
  max-width: 720px;
  margin: 0 auto;
  border: 1px solid color-mix(in srgb, var(--color-border) 88%, #8f877c 12%);
  border-radius: 20px;
  background: color-mix(in srgb, var(--color-surface) 97%, #fff 3%);
  box-shadow: 0 2px 10px rgb(43 36 29 / 5%), 0 1px 2px rgb(43 36 29 / 4%);
  transition: border-color 160ms ease, box-shadow 160ms ease;
}

.ai-composer__box :deep(.elx-x-sender),
.ai-composer__box :deep(.elx-x-sender:focus-within) { border: 0; border-radius: inherit; box-shadow: none; }
.ai-composer__box :deep(.elx-x-sender::after) { border: 0; }
.ai-composer__sender { --el-border-radius-base: var(--radius-md); }
.ai-composer__sender :deep(.elx-x-sender__content) { padding: 6px 10px 8px; }
.ai-composer__sender :deep(.elx-x-sender__chat-room) { min-height: 72px; }
.ai-composer__sender :deep(.chat-rich-text) { max-height: 140px; min-height: 72px; padding: 10px 8px; font-size: 15px; line-height: 1.55; }
.ai-composer__sender :deep(.chat-placeholder-wrap) { padding: 10px 8px; font-weight: 400; }
.ai-composer__sender :deep(.elx-x-sender__updown-action-list) { min-height: 42px; align-items: center; }
.ai-composer__sender :deep(.elx-x-sender__prefix) { padding-left: 0; }
.ai-composer__sender :deep(.elx-x-sender__action-list) { height: auto; }
.ai-attachments { max-width: 720px; margin: 0 auto 7px; }
.ai-thinking { margin: 0; --elx-thinking-trigger-bg: var(--color-surface); --elx-thinking-trigger-bg-hover: var(--chat-rail-bg); --elx-thinking-trigger-border-color: var(--color-border); }
.ai-thinking :deep(.elx-thinking__trigger) { width: auto; padding: 7px 10px; }
.ai-thinking :deep(.elx-thinking__content) { color: var(--color-text-muted); }

.ai-composer__box:focus-within {
  border-color: color-mix(in srgb, var(--color-primary) 28%, var(--color-border));
  box-shadow: 0 3px 12px rgb(43 36 29 / 6%), 0 0 0 2px color-mix(in srgb, var(--color-primary) 4%, transparent);
}

@keyframes composer-menu-in {
  from { opacity: 0; transform: translateY(5px) scale(.985); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}

.ai-composer__box.is-disabled { opacity: 0.85; }

.ai-composer__input {
  display: block;
  width: 100%;
  min-height: 52px;
  max-height: 140px;
  resize: none;
  border: none;
  outline: none;
  background: transparent;
  padding: 16px 18px 4px;
  font: inherit;
  font-size: 15px;
  line-height: 1.55;
  color: var(--color-text);
  box-sizing: border-box;
}

.ai-composer__input::placeholder { color: var(--color-text-subtle); }

.ai-composer__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 10px 10px 10px;
}

.ai-composer__actions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.ai-composer__file {
  position: absolute;
  width: 0;
  height: 0;
  opacity: 0;
  pointer-events: none;
}

.icon-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: 8px;
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
  transition: background 140ms, color 140ms;
}

.icon-btn:hover:not(:disabled) {
  background: color-mix(in srgb, var(--parchment-300) 45%, transparent);
  color: var(--color-text);
}

.icon-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

.icon-btn.is-active {
  color: var(--color-primary);
  background: color-mix(in srgb, var(--color-primary) 10%, transparent);
}

.ai-composer__speech-err {
  font-size: 11px;
  color: var(--color-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 140px;
}

.agent-run-read-error {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 14px;
  margin: 12px 0;
  padding: 11px 14px;
  border: 1px solid color-mix(in srgb, var(--color-danger, #b4533c) 30%, transparent);
  border-radius: 10px;
  background: color-mix(in srgb, var(--color-danger, #b4533c) 7%, transparent);
  color: var(--color-text-primary, #3b352c);
  font-size: 13px;
}

.agent-run-read-error button {
  min-height: 36px;
  padding: 7px 11px;
  border: 1px solid var(--color-border, #d7d0c5);
  border-radius: 8px;
  background: var(--color-surface, #fff);
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.agent-run-read-error button:focus-visible {
  outline: 2px solid var(--color-primary, #b85c38);
  outline-offset: 2px;
}

.agent-run-read-error button:disabled {
  opacity: .6;
  cursor: not-allowed;
}

.agent-followup-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  padding-top: 4px;
  color: var(--color-text-muted);
  font-size: 12px;
  line-height: 1.55;
}

.agent-followup-actions button {
  min-height: 38px;
  padding: 7px 11px;
  border: 1px solid var(--color-primary);
  border-radius: 8px;
  background: color-mix(in srgb, var(--color-primary) 8%, var(--color-surface));
  color: var(--color-primary);
  font: inherit;
  cursor: pointer;
}

.agent-followup-actions button:disabled { opacity: .55; cursor: not-allowed; }
.agent-followup-actions .agent-followup-actions__secondary {
  border-color: var(--color-border);
  background: var(--color-surface);
  color: var(--color-text-muted);
}
.agent-followup-actions button:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }

.ai-composer__right {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-left: auto;
}

.composer-mode { display: inline-flex; align-items: center; gap: 6px; min-height: 34px; padding: 6px 8px; border: 0; border-radius: 7px; background: transparent; color: var(--color-text); font: inherit; font-size: 13px; cursor: pointer; white-space: nowrap; }
.composer-mode:hover:not(:disabled) { background: var(--chat-rail-bg); color: var(--color-text); }
.composer-mode:focus-visible { outline: 2px solid var(--color-primary); outline-offset: 2px; }
.composer-mode:disabled { opacity: .55; cursor: not-allowed; }

.send-btn {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: none;
  border-radius: var(--radius-md);
  background: var(--color-primary);
  color: #fff;
  cursor: pointer;
  transition: opacity 160ms, transform 160ms;
}

.send-btn:hover:not(:disabled) {
  opacity: 0.88;
  transform: translateY(-1px);
}

.send-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
  transform: none;
}
.send-btn__spinner { animation: ai-file-transfer 1s linear infinite; }

@media (max-width: 760px) {
  .ai-rail {
    position: absolute;
    z-index: 3;
    inset: 0 auto 0 0;
    width: min(82vw, 300px);
    box-shadow: var(--shadow-lg);
  }
  .ai-rail-backdrop {
    position: absolute;
    z-index: 2;
    inset: 0 0 0 min(82vw, 300px);
    display: block;
    border: 0;
    background: rgba(0, 0, 0, .26);
    cursor: pointer;
  }
  .ai-topbar { padding: 10px 12px; }
  .ai-topbar__home { display: grid; }
  .ai-topbar__reset--new { display: inline-flex; }
}

@media (max-width: 640px) {
  .ai-topbar,
  .ai-messages,
  .ai-composer { padding-left: 12px; padding-right: 12px; }
  .welcome__title { font-size: 22px; }
  .welcome__component :deep(.elx-welcome__title) { font-size: 22px; }
  .msg__user-col { max-width: 88%; }
  .msg--assistant {
    grid-template-columns: 24px minmax(0, 1fr);
    gap: 10px;
  }
  .ai-main--empty .ai-messages { padding-top: 18px; }
  .ai-main--empty .ai-composer__input { min-height: 85px; }
  .welcome__shortcuts { margin-top: 18px; }
  .composer-menu, .composer-mention-menu { left: 12px; bottom: 78px; }
  .composer-menu--mode { left: 12px; right: auto; bottom: calc(100% - 8px); }
  .ai-composer__context { align-items: flex-start; gap: 5px 8px; }
  .ai-composer__mode-hint { font-size: 11px; }
}

@media (prefers-reduced-motion: reduce) {
  .msg { animation: none; transition: none; }
  .ai-session-state__spinner { animation: none; }
  .send-btn__spinner { animation: none; }
  .composer-menu { animation: none; }
  .ai-composer__box,
  .icon-btn,
  .send-btn { transition: none; }
}
</style>
