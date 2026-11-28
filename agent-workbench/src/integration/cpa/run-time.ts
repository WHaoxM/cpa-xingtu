// CPA AgentRunRepository writes UTC into MySQL DATETIME. The run and
// published-history projections can still omit the zone (with a T or space).
// Do not apply this to legacy non-run conversation timestamps.
const naiveRunTime = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?$/

export function parseCpaRunTime(value?: string) {
  if (!value) return NaN
  return Date.parse(naiveRunTime.test(value) ? value.replace(' ', 'T') + 'Z' : value)
}

export function elapsedLabel(ms: number | undefined) {
  if (ms === undefined) return undefined
  if (ms < 1000) return `${ms} 毫秒`
  if (ms < 60_000) return `${Math.floor(ms / 100) / 10} 秒`
  const seconds = Math.floor(ms / 1000)
  const h = Math.floor(seconds / 3600)
  const m = Math.floor(seconds % 3600 / 60)
  return `${h ? `${h} 小时 ` : ''}${m ? `${m} 分 ` : ''}${seconds % 60} 秒`
}
