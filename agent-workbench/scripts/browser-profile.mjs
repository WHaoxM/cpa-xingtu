// Browser packages only. Do not infer access from the Host's full Web profile:
// it also includes settings for secrets, terminal, local paths and plugins.
export const browserPackages = [
  'client/modules', 'client/connection', 'typert/registry', 'api/gateway', 'api/remotes',
  'api/remote-access', 'api/session-controller', 'api/workspace-controller', 'api/workspace-files',
  'client/file-upload', 'client/resources', 'client/locale', 'client/shortcuts',
  'client/ui-shortcuts', 'client/ui-settings', 'client/ui-theme', 'client/ui-renderer',
  'client/ui-layout', 'client/ui-context-menu', 'client/ui-session', 'client/ui-file-drag',
  'client/ui-sidebar', 'client/ui-sidebar-right', 'client/ui-sidebar-documentpreview', 'client/ui-workspace',
  'client/ui-conversation', 'client/ui-input-trigger', 'client/ui-chat',
  'client/ui-attachment', 'client/ui-tool', 'client/ui-skill', 'client/ui-approval', 'client/ui-user-questions', 'client/ui-deliverables',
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

// Adapt only the two Chinese running labels in the pinned native chat bundle.
export function adaptRunningStatusCopy(packageId, original) {
  if (packageId !== '@deepseek-ai/dsh-client-ui-chat') return original
  let changed = original
  for (const [key, from, to] of [
    ['chat.deepDiving', '深度求索中', '正在处理'],
    ['chat.deepDivingFor', '深度求索中，用时 {duration} ···', '正在处理，用时 {duration} ···'],
  ]) {
    const entry = `${JSON.stringify(key)}: ${JSON.stringify(from)}`
    if (changed.split(entry).length !== 2) {
      throw new Error(`Pinned chat bundle must have exactly one Chinese ${key} entry`)
    }
    changed = changed.replace(entry, `${JSON.stringify(key)}: ${JSON.stringify(to)}`)
  }
  return changed
}

// Keep the original turn-process component, collapse behavior, styles and
// duration formatter. CPA history contains view-only message groups, not a
// native wall clock; only an owner-bound settlement may supply their timing.
export function adaptHistorySettlement(packageId, original) {
  if (packageId !== '@deepseek-ai/dsh-client-ui-chat') return original
  const reason = 'const reason = turn.end?.data.reason.kind;\n\t\t\tconst stopped = reason === "aborted" || reason === "interrupted";'
  const nativeClock = 'const elapsedMs = turn.start === void 0 || turn.end === void 0 ? void 0 : Math.max(1e3, turn.end.time - turn.start.time);'
  const nativeDuration = 'const duration = elapsedMs === void 0 || stopped || reason === "error" ? void 0 : formatRunDuration(elapsedMs, t);'
  const nativeLabel = 'const label = stopped ? t("message.stopped") : reason === "error" ? t("message.turnProcess.failed") : duration === void 0 ? t("message.turnProcess.worked") : t("message.turnProcess.took");'
  const nativeAnnouncement = 'const announcement = stopped ? t("message.stopped") : reason === "error" ? t("message.turnProcess.failed") : t("message.turnProcess.worked");'
  const nativeRunningLabel = 'const label = startTime === void 0 ? t("chat.deepDiving") : t("chat.deepDivingFor", { duration: formatRunDuration(Math.max(1e3, now - startTime), t).map((part) => part.text).join("") });'
  const nativeRunningClock = 'return location?.kind === "turn" || location?.kind === "step" ? location.turn.status === "open" ? location.turn.start?.time : void 0 : void 0;'
  let changed = original
  for (const [from, to] of [
    [reason, reason.replace('\n', '\n\t\t\tif (reason === "cpa/recorded-message") return null;\n\t\t\tconst cpa = turn.end?.data.reason;\n')],
    [nativeClock, nativeClock.replace('= ', '= cpa?.cpaRecorded === true ? cpa.cpaElapsedMs : ')],
    [nativeDuration, nativeDuration.replace('stopped || reason === "error"', '(cpa?.cpaRecorded !== true && (stopped || reason === "error"))')],
    [nativeLabel, `${nativeLabel.replace('const label = ', 'const originalLabel = ')}\n\t\t\tconst label = cpa?.cpaPartial === true ? (t("message.turnProcess.worked") === "已完成" ? "部分完成" : "Partially completed") + (duration === void 0 ? "" : " · ") : (stopped || reason === "error") && duration !== void 0 ? originalLabel + " · " : originalLabel;`],
    [nativeAnnouncement, nativeAnnouncement.replace('= stopped', '= cpa?.cpaPartial === true ? label : stopped')],
    // A null clock is deliberately unmeasured; an ordinary native Turn
    // without this metadata still uses its original actual start marker.
    [nativeRunningClock, nativeRunningClock.replace('location.turn.start?.time',
      '(location.turn.start?.data.cpaRunClock === null ? void 0 : location.turn.start?.data.cpaRunClock ?? location.turn.start?.time)')],
    [nativeRunningLabel, nativeRunningLabel.replace('Math.max(1e3, now - startTime)', 'Math.max(0, now - startTime)')],
  ]) {
    if (changed.split(from).length !== 2) throw new Error('Pinned native turn settlement changed')
    changed = changed.replace(from, to)
  }
  return changed
}

export function adaptPresentHostAddress(packageId, original) {
  if (packageId !== '@deepseek-ai/dsh-client-ui-deliverables') return original
  const entry = 'const PRESENT_HOST_ROUTE = PRESENT_HOST_PATH.slice(1);'
  if (original.split(entry).length !== 2) throw new Error('Pinned presentation Host route changed')
  return original.replace(entry, 'const PRESENT_HOST_ROUTE = "/api/agent/workbench/present-host";')
}
