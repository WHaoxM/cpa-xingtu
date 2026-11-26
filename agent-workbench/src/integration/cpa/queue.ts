import type { ConversationInputReceipt, InboxMutation } from '../../../../src/api/agentTask'
import { cpaWorkbenchApi } from './session-api'

const inputId = /^input_[a-f0-9]{32}$/
type EditOrRemove = { action: 'edit'; input_id: string; message: string } | { action: 'remove'; input_id: string }
type QueueIntent = EditOrRemove | { action: 'stop' | 'continue' }
type TextBlock = { type: 'text'; text: string }
type FileBlock = { type: 'file'; attachment: { attachmentId: string; name: string; bytes: number } }
type Row = {
  id: string
  role: 'user'
  content: (TextBlock | FileBlock)[]
  source: { kind: 'user'; rpcId?: string }
}

export function readNativeQueueEdit(row: unknown, value: unknown): { intent: EditOrRemove; revision: number } {
  const parts = typeof row === 'string' ? /^(input_[a-f0-9]{32}):(\d{1,16})$/.exec(row) : null
  if (!parts?.[1] || !Number.isSafeInteger(Number(parts[2])) || !value || typeof value !== 'object' || !('kind' in value)) {
    throw new Error('待处理消息标识已失效，请重新读取。')
  }
  const revision = Number(parts[2])
  if (value.kind === 'remove') return { intent: { action: 'remove', input_id: parts[1] }, revision }
  if (value.kind === 'edit' && 'content' in value && Array.isArray(value.content) &&
      value.content.every(block => block?.type === 'text' && typeof block.text === 'string')) {
    const message = value.content.map(block => block.text).join('')
    if (message.trim() && message.length <= 48_000) {
      return { intent: { action: 'edit', input_id: parts[1], message }, revision }
    }
  }
  throw new Error('星途不支持立即改向，且只接受非空的排队文本修改。')
}

export async function applyQueueOperation(
  sessionId: string, expectedRevision: number, intent: QueueIntent, signal?: AbortSignal,
) {
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('队列版本无法核对。')
  const before = await cpaWorkbenchApi.readInputs(sessionId)
  signal?.throwIfAborted()
  if (before.task?.revision !== expectedRevision || ('input_id' in intent &&
      !before.task.inbox?.some(item => item.input_id === intent.input_id))) {
    throw new Error('该消息可能已准入或队列已变化，未修改。')
  }
  const payload: InboxMutation = { ...intent, expected_revision: expectedRevision }
  // The idempotency key covers exactly this user operation and revision; it
  // doesn't persist draft contents in the browser.
  const bytes = new TextEncoder().encode(JSON.stringify([sessionId, payload]))
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    value => value.toString(16).padStart(2, '0')).join('')
  signal?.throwIfAborted()
  return cpaWorkbenchApi.changeInbox(sessionId, payload, `harness-queue-${digest}`)
}

function inboxValue(snapshot: ConversationInputReceipt, rpcIdFor: (id: string) => string | undefined) {
  const revision = snapshot.task.revision
  const rows: Row[] = []
  for (const item of snapshot.task.inbox ?? []) {
    if (!inputId.test(item.input_id) || typeof item.message !== 'string') continue
    const content: Row['content'] = [{ type: 'text', text: item.message }]
    for (const ref of item.attachment_refs ?? []) {
      if (!/^file_[A-Za-z\d_-]+$/.test(ref.file_id) || typeof ref.name !== 'string' ||
          !Number.isSafeInteger(ref.bytes) || ref.bytes < 0) continue
      content.push({ type: 'file', attachment: { attachmentId: ref.file_id, name: ref.name, bytes: ref.bytes } })
    }
    const rpcId = rpcIdFor(item.input_id)
    rows.push({
      // Native edit controls pass back only the row ID, so pair it with the
      // exact displayed task revision. Older forms can't overwrite new state.
      id: `${item.input_id}:${revision}`, role: 'user', content,
      source: { kind: 'user', ...(rpcId ? { rpcId } : {}) },
    })
  }
  return { 'next-turn': rows, 'next-step': [] }
}

type Snapshot = { revision: number; seq: number; signature: string; value: ReturnType<typeof inboxValue> }

/** The original controller's inbox feed, ordered locally without minting durable journal events. */
export function createQueueProjection() {
  const latest = new Map<string, Snapshot>()
  const listeners = new Set<() => void>()

  function observe(sessionId: string, snapshot: ConversationInputReceipt, rpcIdFor: (id: string) => string | undefined, throughSeq?: number) {
    const revision = snapshot.task?.revision
    const previous = latest.get(sessionId)
    if (!Number.isSafeInteger(revision) || revision < 0 || (previous && previous.revision > revision)) return
    const value = inboxValue(snapshot, rpcIdFor)
    const signature = JSON.stringify([snapshot.task.queue_paused ?? false, value])
    const floor = throughSeq ?? -1
    if (previous?.signature === signature && previous.revision === revision && previous.seq > floor) return
    // A reopened history cut can clear keys older than it. Order this value
    // strictly after that cut while never changing the durable message cursor.
    const seq = Math.max(floor + 1, (previous?.seq ?? -1) + 1)
    latest.set(sessionId, { revision, seq, signature, value })
    listeners.forEach(wake => wake())
  }

  async function* follow(signal: AbortSignal) {
    const emitted = new Map<string, Snapshot>()
    const changed = () => [...latest].some(([id, value]) => emitted.get(id) !== value)
    // Seed nothing at the history cut; carry each queue value/watermark in
    // its own original SessionControlFrame and continue with replacements.
    yield { type: 'baseline', value: { projections: {} } }
    while (!signal.aborted) {
      for (const [sessionId, snapshot] of latest) {
        if (signal.aborted) return
        if (emitted.get(sessionId) === snapshot) continue
        emitted.set(sessionId, snapshot)
        yield { type: 'projection', sessionId, key: 'inbox', value: snapshot.value, seq: snapshot.seq }
      }
      await new Promise<void>(resolve => {
        const wake = () => {
          listeners.delete(wake)
          signal.removeEventListener('abort', wake)
          resolve()
        }
        listeners.add(wake)
        signal.addEventListener('abort', wake, { once: true })
        if (signal.aborted || changed()) wake()
      })
    }
  }

  return { observe, follow }
}
