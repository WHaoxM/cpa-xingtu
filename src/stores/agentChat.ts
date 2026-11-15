/**
 * Multi-conversation workspace (Claude / Qoder style).
 *
 * Isolation boundary:
 * - Each thread binds one backend session_id (STM: history / blackboard / summary)
 * - UI tape is per-thread; switching never merges messages
 * - Student MEMORY.md remains shared LTM by design (not chat STM)
 */
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { AIMessage, MessagePart } from '@/types'
import { getApiMode } from '@/api/config'
import {
  archiveSession,
  clearAgentSessionId,
  createSession,
  deleteSession,
  getAgentSessionId,
  getSessionHistory,
  listSessions,
  setAgentSessionId,
  mapAgentToolCalls,
  type AgentHistoryMessage,
  type AgentSessionListItem,
} from '@/api/agent'
import { useUserStore } from '@/stores/user'

export type AgentConversation = {
  sessionId: string
  title: string
  updatedAt: string
  status: string
  messages: AIMessage[]
  /** Loaded from backend history at least once */
  hydrated: boolean
  /** Temporary route target; hidden until the backend confirms it exists. */
  provisional?: boolean
}

function nowStamp(): string {
  return new Date().toISOString().replace('T', ' ').substring(0, 16)
}

function titleFromText(text: string, fallback = '新对话'): string {
  const t = (text || '').trim().replace(/\s+/g, ' ')
  if (!t) return fallback
  return t.length > 28 ? `${t.slice(0, 28)}…` : t
}

function isPlaceholderTitle(title?: string): boolean {
  const normalized = (title || '').trim()
  return !normalized || normalized === '新对话' || normalized === '对话'
    || /^对话\s+session_[a-z\d_-]+$/iu.test(normalized)
}

function titleFromMessages(messages: AIMessage[]): string | undefined {
  const firstUser = messages.find(message => message.role === 'user' && message.content.trim())
  return firstUser ? titleFromText(firstUser.content) : undefined
}

function normalizeHistoryParts(row: AgentHistoryMessage): MessagePart[] | undefined {
  const parts = row.parts || row.metadata?.parts_v1
  if (Array.isArray(parts) && parts.length) return parts
  if (row.content) return [{ type: 'text', text: String(row.content) }]
  return undefined
}

function mapHistoryToMessages(rows: AgentHistoryMessage[]): AIMessage[] {
  return rows
    .filter(r => r.role === 'user' || r.role === 'assistant')
    .map((r, i) => {
      const timestamp = r.timestamp || r.created_at
      const toolCalls = mapAgentToolCalls(r.tool_calls || r.metadata?.tool_calls)
      const upgradeHint = r.metadata?.upgrade_hint
      const attachments = normalizeHistoryParts(r)?.filter(part => part.type === 'attachment' && !!part.title)
        .map(part => ({ name: (part as {title:string}).title }))
      return {
        id: r.id || r.message_id || `hist_${i}_${String(timestamp || i)}`,
        role: r.role as 'user' | 'assistant',
        content: String(r.content || ''),
        timestamp: timestamp
          ? String(timestamp).replace('T', ' ').substring(0, 16)
          : nowStamp(),
        status: 'done' as const,
        toolCalls: toolCalls.length ? toolCalls : undefined,
        parts: normalizeHistoryParts(r),
        attachments: attachments?.length ? attachments : undefined,
        artifacts: r.artifacts || r.metadata?.artifacts,
        turnId: r.turn_id || r.metadata?.turn_id,
        outcome: r.outcome || r.metadata?.outcome,
        interactionMode: r.interaction_mode || r.metadata?.interaction_mode,
        upgradeHint,
      }
    })
}

function resolveUserId(): string {
  const user = useUserStore()
  return user.currentUser?.id || (getApiMode() === 'http' ? '' : 'demo_student')
}

export const useAgentChatStore = defineStore(
  'agentChat',
  () => {
    const user = useUserStore()
    const conversations = ref<AgentConversation[]>([])
    const activeSessionId = ref<string | null>(null)
    const bootstrapped = ref(false)
    const switching = ref(false)
    const sessionListError = ref('')
    const historyError = ref('')
    const userScopeId = ref<string | null>(resolveUserId() || null)
    let ownerGeneration = 0
    let switchSequence = 0
    let sessionListRequestSequence = 0
    let newConversationPromise: Promise<string | null> | null = null
    const historyRequestSequences = new Map<string, number>()

    function alignOwnerScope(): string {
      const ownerId = resolveUserId()
      if (userScopeId.value !== (ownerId || null)) {
        ownerGeneration++
        userScopeId.value = ownerId || null
        conversations.value = []
        activeSessionId.value = null
        clearAgentSessionId()
        bootstrapped.value = false
        switching.value = false
        sessionListRequestSequence++
        newConversationPromise = null
        historyRequestSequences.clear()
        sessionListError.value = ''
        historyError.value = ''
      }
      return ownerId
    }

    function isOwnerScopeCurrent(ownerId: string, generation: number): boolean {
      return generation === ownerGeneration
        && resolveUserId() === ownerId
        && userScopeId.value === (ownerId || null)
    }

    watch(() => user.currentUser?.id, () => { alignOwnerScope() }, { flush: 'sync' })

    const activeConversation = computed(() =>
      conversations.value.find(c => c.sessionId === activeSessionId.value) || null,
    )

    const messages = computed<AIMessage[]>(() => activeConversation.value?.messages ?? [])

    const sidebarItems = computed(() =>
      [...conversations.value]
        .filter(c => !c.provisional)
        .filter(c => c.status !== 'archived' || c.messages.some(m => m.role === 'user'))
        .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1)),
    )

    function touchConversation(sessionId: string, patch?: Partial<AgentConversation>) {
      const idx = conversations.value.findIndex(c => c.sessionId === sessionId)
      if (idx < 0) return
      const cur = conversations.value[idx]!
      conversations.value[idx] = {
        ...cur,
        ...patch,
        updatedAt: patch?.updatedAt || new Date().toISOString(),
      }
    }

    function upsertMeta(item: AgentSessionListItem, messages: AIMessage[] = [], hydrated = false) {
      const sid = item.session_id
      if (!sid) return
      const existing = conversations.value.find(c => c.sessionId === sid)
      const serverTitle = item.title?.trim()
      const localTitle = !isPlaceholderTitle(existing?.title)
        ? existing?.title
        : titleFromMessages(existing?.messages.length ? existing.messages : messages)
      // Unified run messages are exposed by canonical history but may not yet
      // be represented in the session-list title projection. A generic list
      // title must not erase a more specific title already derived from history.
      const title = !isPlaceholderTitle(serverTitle)
        ? serverTitle!
        : localTitle || serverTitle || '新对话'
      const next: AgentConversation = {
        sessionId: sid,
        title,
        updatedAt: item.updated_at || existing?.updatedAt || new Date().toISOString(),
        status: item.status || existing?.status || 'active',
        messages: messages.length ? messages : (existing?.messages ?? []),
        hydrated: hydrated || existing?.hydrated || false,
      }
      if (existing) {
        Object.assign(existing, {
          title: next.title,
          updatedAt: next.updatedAt,
          status: next.status,
          messages: messages.length ? messages : existing.messages,
          hydrated: next.hydrated,
          provisional: false,
        })
      } else {
        conversations.value.unshift(next)
      }
    }

    async function refreshSessionList(): Promise<boolean> {
      if (getApiMode() !== 'http') return true
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      const requestSequence = ++sessionListRequestSequence
      if (!ownerId) {
        sessionListError.value = '登录状态已失效，请重新登录后查看历史对话。'
        return false
      }
      try {
        const rows = await listSessions(ownerId, 40)
        if (!isOwnerScopeCurrent(ownerId, generation) || requestSequence !== sessionListRequestSequence) return false
        const serverIds = new Set(rows.map(row => row.session_id).filter(Boolean))
        conversations.value = conversations.value.filter(c => serverIds.has(c.sessionId))
        // Keep the selected identity until its history is checked. It may be
        // a valid older conversation outside this bounded list, or a broken
        // deep link; bootstrap must not silently substitute another session.
        for (const row of rows) {
          if (!row.session_id) continue
          upsertMeta(row)
        }
        sessionListError.value = ''
        return true
      } catch (e) {
        if (!isOwnerScopeCurrent(ownerId, generation) || requestSequence !== sessionListRequestSequence) return false
        console.warn('[agentChat] listSessions failed', e)
        sessionListError.value = e instanceof Error ? e.message : '历史对话列表暂时无法读取。'
        return false
      }
    }

    async function hydrateSession(sessionId: string): Promise<void> {
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      const conv = conversations.value.find(c => c.sessionId === sessionId)
      if (!conv || conv.hydrated) return
      if (getApiMode() !== 'http') {
        conv.hydrated = true
        return
      }
      if(activeSessionId.value===sessionId)historyError.value = ''
      const requestKey = `${ownerId}|${sessionId}`
      const requestSequence = (historyRequestSequences.get(requestKey) || 0) + 1
      historyRequestSequences.set(requestKey, requestSequence)
      try {
        const hist = await getSessionHistory(sessionId, 80)
        if (!isOwnerScopeCurrent(ownerId, generation) || historyRequestSequences.get(requestKey) !== requestSequence) return
        const current = conversations.value.find(c => c.sessionId === sessionId)
        if (!current) return
        const serverMessages=mapHistoryToMessages(hist)
        const serverIds=new Set(serverMessages.map(message=>message.id))
        const taskOverlaysById=new Map(current.messages
          .filter(message=>message.id.startsWith('task-user-')||message.id.startsWith('task-reply-'))
          .map(message=>[message.id,message]))
        for(const message of serverMessages){
          const overlay=taskOverlaysById.get(message.id)
          if(!overlay)continue
          if(!message.content.trim()&&overlay.content.trim())message.content=overlay.content
          if(!message.parts?.length&&overlay.parts?.length)message.parts=overlay.parts
          if(!message.attachments?.length&&overlay.attachments?.length)message.attachments=overlay.attachments
        }
        const taskOverlays=current.messages.filter(message=>
          (message.id.startsWith('task-user-')||message.id.startsWith('task-reply-'))&&!serverIds.has(message.id))
        const merged=[...serverMessages]
        for(const overlay of taskOverlays){
          const runId=overlay.id.startsWith('task-user-')?overlay.id.slice('task-user-'.length):overlay.id.slice('task-reply-'.length)
          if(overlay.id.startsWith('task-user-')){
            const replyIndex=merged.findIndex(message=>message.id===`task-reply-${runId}`)
            merged.splice(replyIndex>=0?replyIndex:merged.length,0,overlay)
          }else{
            const userIndex=merged.findIndex(message=>message.id===`task-user-${runId}`)
            const replyIndex=merged.findIndex(message=>message.id===`task-reply-${runId}`)
            if(replyIndex>=0)continue
            merged.splice(userIndex>=0?userIndex+1:merged.length,0,overlay)
          }
        }
        current.messages = merged
        current.hydrated = true
        if (isPlaceholderTitle(current.title)) {
          const title = titleFromMessages(current.messages)
          if (title) current.title = title
        }
        current.provisional = false
      } catch (e) {
        if (!isOwnerScopeCurrent(ownerId, generation) || historyRequestSequences.get(requestKey) !== requestSequence) return
        console.warn('[agentChat] hydrate failed', e)
        if(activeSessionId.value===sessionId)historyError.value = e instanceof Error ? e.message : '这段对话暂时无法读取，请重试。'
      }
    }

    async function switchSession(sessionId: string): Promise<void> {
      if (!sessionId) return
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      const existing = conversations.value.find(c => c.sessionId === sessionId)
      if (sessionId === activeSessionId.value && (getApiMode() !== 'http' || existing?.hydrated)) return
      if(switching.value)return
      const sequence = ++switchSequence
      const isCurrentSwitch = () => sequence === switchSequence && isOwnerScopeCurrent(ownerId, generation)
      switching.value = true
      try {
        historyError.value = ''
        setAgentSessionId(sessionId)
        activeSessionId.value = sessionId
        if (!existing) {
          conversations.value.unshift({
            sessionId,
            title: '新对话',
            updatedAt: new Date().toISOString(),
            status: 'active',
            messages: [],
            hydrated: false,
            provisional: true,
          })
        }
        await hydrateSession(sessionId)
        if (!isCurrentSwitch()) return
        const current = conversations.value.find(c => c.sessionId === sessionId)
        if (current?.provisional) {
          if (historyError.value) {
            conversations.value = conversations.value.filter(c => c.sessionId !== sessionId)
          } else {
            current.provisional = false
          }
        }
      } finally {
        if (isCurrentSwitch()) switching.value = false
      }
    }

    async function startNewConversation(opts?: { archivePrevious?: boolean }): Promise<string | null> {
      if(newConversationPromise)return newConversationPromise
      if(switching.value)return null
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      if (getApiMode() === 'http' && (!ownerId || sessionListError.value)) return null
      const prev = activeSessionId.value
      const prevConv = activeConversation.value
      const hadUser = Boolean(prevConv?.messages.some(m => m.role === 'user'))

      // New backend session → empty STM (history/blackboard/summary). Do not reuse prev id.
      switching.value=true
      let operation!:Promise<string|null>
      operation=(async()=>{
        try {
          const created = await createSession(ownerId)
          const sid = created.session_id
          if (!sid) return null
          if (!isOwnerScopeCurrent(ownerId, generation)) {
            if (getAgentSessionId() === sid) clearAgentSessionId()
            return null
          }
          sessionListRequestSequence++
          setAgentSessionId(sid)
          upsertMeta(
            {
              session_id: sid,
              title: '新对话',
              status: 'active',
              updated_at: new Date().toISOString(),
              message_count: 0,
            },
            [],
            true,
          )
          historyError.value = ''
          activeSessionId.value = sid

          // Optional archive: default keep previous thread switchable (Claude/Qoder style)
          if (opts?.archivePrevious === true && prev && hadUser && prev !== sid) {
            archiveSession(prev).then(() => {
              if (!isOwnerScopeCurrent(ownerId, generation)) return
              touchConversation(prev, { status: 'archived' })
            }).catch(() => {})
          }
          return sid
        } catch (e) {
          console.warn('[agentChat] startNewConversation failed', e)
          return null
        } finally {
          if(newConversationPromise===operation){newConversationPromise=null;if(isOwnerScopeCurrent(ownerId,generation))switching.value=false}
        }
      })()
      newConversationPromise=operation
      return operation
    }

    async function ensureActiveSession(): Promise<string> {
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      if (getApiMode() === 'http' && (!resolveUserId() || sessionListError.value)) {
        throw new Error(sessionListError.value || '登录状态已失效，请重新登录后继续。')
      }
      let current = activeSessionId.value || getAgentSessionId()
      if (getApiMode() === 'http' && historyError.value) throw new Error(historyError.value)
      if (current) {
        const conv = conversations.value.find(c => c.sessionId === current)
        if (getApiMode() === 'http' && !conv) {
          if (activeSessionId.value === current) activeSessionId.value = null
          clearAgentSessionId()
          current = ''
        }
        if (current && conv) {
          const activeSessionAtStart = activeSessionId.value
          if (getApiMode() === 'http' && !conv.hydrated) {
            await hydrateSession(current)
            if (!isOwnerScopeCurrent(ownerId, generation)
              || activeSessionId.value !== activeSessionAtStart
              || (!!activeSessionId.value && activeSessionId.value !== current))
              throw new Error('会话已切换，请在当前会话重新提交。')
            if (!conv.hydrated) throw new Error(historyError.value || '历史对话暂时无法读取，请重试。')
          }
          if (!isOwnerScopeCurrent(ownerId, generation) || (activeSessionId.value && activeSessionId.value !== current))
            throw new Error('会话已切换，请在当前会话重新提交。')
          setAgentSessionId(current)
          activeSessionId.value = current
          return current
        }
      }
      const sid = await startNewConversation({ archivePrevious: false })
      if (!isOwnerScopeCurrent(ownerId, generation)) throw new Error('账号已切换，请在当前账号重新提交。')
      if (!sid) throw new Error('无法创建会话')
      return sid
    }

    function addMessageToSession(sid: string, message: Omit<AIMessage, 'id'> & {id?:string}): AIMessage {
      const conv = conversations.value.find(c => c.sessionId === sid)
      if (!conv) throw new Error('会话不存在')
      const row: AIMessage = {
        ...message,
        id: message.id || `ai_msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      }
      // An unfinished run has no published reply in the persisted timeline.
      // Its UI-only status placeholder may be reconstructed after newer turns
      // during hydration; keep it beside its own input instead of appending it
      // after unrelated completed replies. Never reorder persisted messages.
      const placeholderRun = row.role === 'assistant' && !row.content && row.id.startsWith('task-reply-')
        ? row.id.slice('task-reply-'.length) : ''
      const inputIndex = placeholderRun
        ? conv.messages.findIndex(item => item.id === `task-user-${placeholderRun}`) : -1
      if (inputIndex >= 0) conv.messages.splice(inputIndex + 1, 0, row)
      else conv.messages.push(row)
      conv.updatedAt = new Date().toISOString()
      if (row.role === 'user' && isPlaceholderTitle(conv.title)) {
        conv.title = titleFromText(row.content)
      }
      return row
    }

    function addMessage(message: Omit<AIMessage, 'id'> & {id?:string}): AIMessage {
      const sid = activeSessionId.value
      if (!sid) throw new Error('无活跃会话')
      return addMessageToSession(sid, message)
    }

    async function removeConversation(sessionId: string): Promise<void> {
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      try {
        const deleted = await deleteSession(sessionId)
        if (!deleted || !isOwnerScopeCurrent(ownerId, generation)) return
      } catch (e) {
        console.warn('[agentChat] delete failed', e)
        if (isOwnerScopeCurrent(ownerId, generation)) historyError.value = e instanceof Error ? e.message : '删除对话失败，请稍后重试。'
        return
      }
      if (!isOwnerScopeCurrent(ownerId, generation)) return
      sessionListRequestSequence++
      conversations.value = conversations.value.filter(c => c.sessionId !== sessionId)
      if (activeSessionId.value === sessionId) {
        const next = conversations.value.find(c => c.status !== 'archived')
        if (next) await switchSession(next.sessionId)
        else await startNewConversation({ archivePrevious: false })
      }
    }

    async function bootstrap(options: { preferredSessionId?: string; createIfEmpty?: boolean } = {}): Promise<void> {
      const ownerId = alignOwnerScope()
      const generation = ownerGeneration
      if (getApiMode() === 'http') {
        if (!ownerId) {
          sessionListError.value = '登录状态已失效，请重新登录后查看历史对话。'
          bootstrapped.value = false
          return
        }
        // A route/page remount (including logout and login again) must read the
        // user's current server sessions and transcript instead of trusting a
        // stale in-memory copy.
        for (const conversation of conversations.value) conversation.hydrated = false
        bootstrapped.value = true
        const loaded = await refreshSessionList()
        if (!isOwnerScopeCurrent(ownerId, generation)) return
        if (!loaded) {
          if (sessionListError.value) bootstrapped.value = false
          return
        }
        const requested = options.preferredSessionId?.trim()
        const preferred = requested
            || activeSessionId.value
            || getAgentSessionId()
            // upsertMeta unshifts new rows, so insertion order reverses the
            // server's newest-first list. Restore in the SAME order shown in
            // the sidebar, while preserving an explicitly selected task.
            || sidebarItems.value.find(c => c.status !== 'archived')?.sessionId
        if (preferred) {
          await switchSession(preferred)
          return
        }
        if (options.createIfEmpty === false) return
        await startNewConversation()
        return
      }

      if (bootstrapped.value) return
      bootstrapped.value = true
      // Restored local tapes are already hydrated; avoid clobbering with empty history fetch
      for (const c of conversations.value) {
        if (c.messages.length > 0) c.hydrated = true
      }
      await startNewConversation()
    }

    return {
      conversations,
      activeSessionId,
      bootstrapped,
      switching,
      sessionListError,
      historyError,
      activeConversation,
      messages,
      sidebarItems,
      bootstrap,
      refreshSessionList,
      switchSession,
      startNewConversation,
      ensureActiveSession,
      addMessage,
      addMessageToSession,
      removeConversation,
      hydrateSession,
    }
  },
  {
    // HTTP conversations contain private server history. Keep only demo
    // transcripts in localStorage; authenticated history is reloaded per user.
    persist: getApiMode() === 'mock' ? {
      key: 'agent-chat-store',
      storage: localStorage,
      pick: ['conversations', 'activeSessionId'],
    } : false,
  },
)
