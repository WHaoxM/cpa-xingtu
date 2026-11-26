// CPA AgentRunRepository writes UTC into MySQL DATETIME. The run and
// published-history projections can still omit the zone (with a T or space).
// Do not apply this to legacy non-run conversation timestamps.
const naiveRunTime = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(\.\d{1,6})?$/

export function parseCpaRunTime(value?: string) {
  if (!value) return NaN
  return Date.parse(naiveRunTime.test(value) ? value.replace(' ', 'T') + 'Z' : value)
}
