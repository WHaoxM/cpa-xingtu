// Browser packages only. Do not infer access from the Host's full Web profile:
// it also includes settings for secrets, terminal, local paths and plugins.
export const browserPackages = [
  'client/modules', 'client/connection', 'typert/registry', 'api/gateway', 'api/remotes',
  'api/remote-access', 'api/session-controller', 'api/workspace-controller',
  'client/file-upload', 'client/resources', 'client/locale', 'client/shortcuts',
  'client/ui-shortcuts', 'client/ui-settings', 'client/ui-theme', 'client/ui-renderer',
  'client/ui-layout', 'client/ui-context-menu', 'client/ui-session', 'client/ui-file-drag',
  'client/ui-sidebar', 'client/ui-sidebar-right', 'client/ui-workspace',
  'client/ui-conversation', 'client/ui-input-trigger', 'client/ui-chat',
  'client/ui-attachment', 'client/ui-tool', 'client/ui-approval', 'client/ui-user-questions', 'client/ui-deliverables',
  'experimental/client-ui-voice-input',
]

// The pinned attachment plugin injects only `slots` and `fileDrag` at
// runtime. Its trajectory integration supplies a gallery only if that
// optional slot exists. Keep the composer/gallery without shipping raw traces.
export const optionalUnusedSlots = new Map([
  ['@deepseek-ai/dsh-client-ui-attachment', new Set(['@deepseek-ai/dsh-client-ui-trajectory'])],
  // The host provisions its recognizer; no desktop plugin settings are exposed.
  ['@deepseek-ai/dsh-experimental-client-ui-voice-input', new Set([
    '@deepseek-ai/dsh-client-ui-plugin-manager', '@deepseek-ai/dsh-client-ui-primitives',
  ])],
])

// This carrier keeps the request pending for the same durable Run. The
// upstream "continued" seat supplies the original answer control, not the
// upstream timeout semantics. Only adapt its localized status copy.
export function adaptPendingQuestionCopy(packageId, original) {
  if (packageId !== '@deepseek-ai/dsh-client-ui-user-questions') return original
  const waiting = ['等待你的回答', 'Waiting for your answer', '回答を待っています',
    'Esperando tu respuesta', 'En attente de ta réponse', 'Warte auf deine Antwort',
    'Ожидается ваш ответ', 'Aguardando sua resposta']
  let index = 0
  const changed = original.replace(/("wait\.continued": )"[^"\r\n]*"/g,
    (match, key) => index < waiting.length ? key + JSON.stringify(waiting[index++]) : match)
  if (index !== waiting.length || [...original.matchAll(/"wait\.continued": /g)].length !== waiting.length) {
    throw new Error('Pinned question bundle must have exactly eight wait status dictionaries')
  }
  return changed
}
