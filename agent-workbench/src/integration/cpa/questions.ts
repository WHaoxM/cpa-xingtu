import type { ConversationInputReceipt, RunInteraction } from '../../../../src/api/agentTask'
import { answerExecution, readExecution } from './execution'

const callIdPattern = /^interaction_[a-f0-9]{32}$/

function questionFrom(row: RunInteraction | null) {
  if (row?.kind !== 'question' || row.request.allow_free_text !== true ||
      !callIdPattern.test(row.request_id) || !row.request.prompt) return undefined
  return { id: row.request_id, question: row.request.prompt,
    options: (row.request.options ?? []).map(label => ({ label })) }
}

/** Project just the owner-visible question, not the worker trace or its intermediate prose. */
export async function readQuestionProjection(sessionId: string, snapshot: ConversationInputReceipt, signal: AbortSignal) {
  const pending = snapshot.run?.status === 'waiting_input'
    ? (await readExecution(sessionId, signal, snapshot)).pending : null
  const question = questionFrom(pending)
  return { active: question ? [{ callId: question.id, questions: [question], state: 'continued' as const }] : [], settled: [] }
}

export async function answerNativeQuestion(sessionId: string, callId: unknown, value: unknown, signal: AbortSignal) {
  if (typeof callId !== 'string' || !callIdPattern.test(callId)) throw new Error('找不到这个问题。')
  const { run, pending } = await readExecution(sessionId, signal)
  const question = questionFrom(pending)
  if (!run || !pending || question?.id !== callId) throw new Error('这个问题已经更新或处理。')
  const answer = value as { answers?: { id?: unknown; selected?: unknown; custom?: unknown }[] } | null
  const item = Array.isArray(answer?.answers) && answer.answers.length === 1 ? answer.answers[0] : null
  if (!item || item.id !== callId || !Array.isArray(item.selected) || item.selected.length > 1 ||
      item.selected.some(label => !question.options.some(option => option.label === label)) ||
      (item.custom !== undefined && (typeof item.custom !== 'string' || item.selected.length > 0))) {
    throw new Error('回答与当前问题不匹配。')
  }
  const text = (typeof item.custom === 'string' ? item.custom : item.selected[0] ?? '').trim()
  if (text.length > 4000 || (item.custom !== undefined && !text)) throw new Error('请填写不超过 4000 字的回答。')
  await answerExecution(sessionId, run, pending, { text, skip: !text && !item.selected.length }, signal)
}
