type Projection = { revision: number; seq: number; signature: string; sessionId: string; key: string; value: object | null }

/** Whole values over the original SessionControl feed, not durable journal entries. */
export function createSessionProjections() {
  const latest = new Map<string, Projection>()
  const listeners = new Set<() => void>()

  function observe(sessionId: string, key: string, revision: number, value: object | null, throughSeq = -1) {
    const id = sessionId + ':' + key
    const previous = latest.get(id)
    if (!Number.isSafeInteger(revision) || revision < 0 || (previous && previous.revision > revision)) return
    const signature = JSON.stringify(value)
    if (previous?.signature === signature && previous.revision === revision && previous.seq > throughSeq) return
    const seq = Math.max(throughSeq + 1, (previous?.seq ?? -1) + 1)
    latest.set(id, { revision, seq, signature, sessionId, key, value })
    listeners.forEach(wake => wake())
  }

  async function* follow(signal: AbortSignal) {
    const emitted = new Map<string, Projection>()
    const changed = () => [...latest].some(([id, value]) => emitted.get(id) !== value)
    yield { type: 'baseline', value: { projections: {} } }
    while (!signal.aborted) {
      for (const [id, snapshot] of latest) {
        if (signal.aborted) return
        if (emitted.get(id) === snapshot) continue
        emitted.set(id, snapshot)
        yield { type: 'projection', sessionId: snapshot.sessionId, key: snapshot.key, value: snapshot.value, seq: snapshot.seq }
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
