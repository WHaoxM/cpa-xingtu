import { httpGet, httpSend } from '../../../../src/api/adapters/httpAdapter'
import type { ApiEnvelope } from '../../../../src/api/types'

const providerId = 'sensevoice-local'

type Capabilities = { available: boolean; maxAudioBytes: number; maxDurationSeconds: number }
type Transcript = { text: string; audioSeconds: number; inferenceSeconds: number }

function data<T>(reply: ApiEnvelope<T>): T {
  if (!reply.success || !reply.data) throw new Error('语音识别暂不可用。')
  return reply.data
}

// Adapt the upstream speech Remote. Recording, selection-safe insertion,
// cancellation and ordinary sending stay with the original composer.
export function createSpeechRemote(verifyOwner: () => Promise<void>) {
  async function catalog(signal?: AbortSignal) {
    await verifyOwner()
    signal?.throwIfAborted()
    const info = data(await httpGet<Capabilities>('/api/agent/voice/capabilities'))
    signal?.throwIfAborted()
    return {
      providers: info.available ? [{ id: providerId, name: 'SenseVoice', location: 'host-local',
        languages: ['auto'], preparation: { phase: 'ready' } }] : [],
      selection: { providerId, language: 'auto' },
      maxDurationSeconds: info.maxDurationSeconds,
      maxAudioBytes: info.maxAudioBytes,
    }
  }

  async function transcribe(request: Record<string, unknown>, signal?: AbortSignal) {
    if (typeof request.audioBase64 !== 'string' ||
        (request.providerId !== undefined && request.providerId !== providerId) ||
        (request.language !== undefined && request.language !== 'auto') ||
        Object.keys(request).some(key => !['audioBase64', 'providerId', 'language'].includes(key))) {
      throw new Error('录音参数无效。')
    }
    await verifyOwner()
    signal?.throwIfAborted()
    const result = data(await httpSend<Transcript>('POST', '/api/agent/voice/transcribe',
      { audioBase64: request.audioBase64 }, undefined, undefined, signal))
    await verifyOwner()
    signal?.throwIfAborted()
    return result
  }

  return { catalog, transcribe }
}
