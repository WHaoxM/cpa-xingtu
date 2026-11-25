import { cpaWorkbenchApi } from './session-api'

const MAX_FILE_BYTES = 20 * 1024 * 1024 // backend/cpa/modules/documents/types.py
const PARSE_WAIT_MS = 120_000
const imageExt = new Map([
  ['image/jpeg', 'jpg'], ['image/png', 'png'], ['image/webp', 'webp'],
])

class UploadNotice extends Error {}

function pause(signal: AbortSignal | null | undefined, ms: number) {
  signal?.throwIfAborted()
  return new Promise<void>(resolve => {
    const done = () => {
      clearTimeout(timer)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener('abort', done, { once: true })
  })
}

async function dimensions(data: Blob) {
  try {
    const bitmap = await createImageBitmap(data)
    try {
      return { width: bitmap.width, height: bitmap.height }
    } finally {
      bitmap.close()
    }
  } catch {
    throw new UploadNotice('无法读取图片，请换用有效的 JPG、PNG 或 WebP 图片。')
  }
}

type Staged = {
  transfer: ReturnType<typeof cpaWorkbenchApi.stageFile>
  failedParse: boolean
}

/**
 * Implements the pinned FileUploadRuntime's __DSH_FILE_UPLOAD__ hook, not a
 * global fetch replacement. Native file selection, removal and retry stay in
 * Harness. Only CPA's authenticated upload/event endpoints can mint a receipt.
 */
export function createAttachmentUpload(verifyOwner: () => Promise<void>) {
  const staged = new WeakMap<Blob, Map<string, Staged>>()
  const confirmed = new Map<string, string>()

  return {
    assertReady(sessionId: string, ids: readonly string[]) {
      if (ids.some(id => confirmed.get(id) !== sessionId)) {
        throw new UploadNotice('附件不属于当前会话，或仍未完成解析；请在当前会话重新选择。')
      }
    },

    async fetch(path: string | URL, init: RequestInit): Promise<Response> {
      const signal = init.signal
      try {
        signal?.throwIfAborted()
        if (typeof path !== 'string' || !path.startsWith('api/session/uploadFileBinary?') ||
            init.method !== 'POST' || !(init.body instanceof Blob)) {
          throw new UploadNotice('此工作台只接受当前会话的文件选择或拖放。')
        }
        const body = init.body
        const query = new URLSearchParams(path.slice(path.indexOf('?') + 1))
        const sessionId = query.get('sessionId')
        const mediaType = query.get('mediaType')
        const ext = mediaType ? imageExt.get(mediaType) : undefined
        const selectedName = query.get('name') || (body instanceof File ? body.name : '')
        const name = selectedName || (ext ? `image.${ext}` : '')
        if (!sessionId || !/^session_[A-Za-z\d_-]{1,96}$/.test(sessionId)) {
          throw new UploadNotice('请先打开或新建一个星途会话。')
        }
        if (mediaType && !ext) throw new UploadNotice('星途目前支持 JPG、PNG 和 WebP 图片。')
        if (!name || !/\.[A-Za-z0-9]+$/.test(name)) throw new UploadNotice('请选择带扩展名的文件。')
        if (body.size === 0 || body.size > MAX_FILE_BYTES) {
          throw new UploadNotice('文件不能为空，且不得大于 20 MB。')
        }

        await verifyOwner()
        await cpaWorkbenchApi.readInputs(sessionId)
        const size = mediaType ? await dimensions(body) : undefined
        signal?.throwIfAborted()
        const slots = staged.get(body) ?? new Map<string, Staged>()
        staged.set(body, slots)
        let item = slots.get(sessionId)
        if (!item) {
          item = {
            transfer: cpaWorkbenchApi.stageFile(sessionId, new File([body], name, {
              type: mediaType ?? (body.type || 'application/octet-stream'),
            })),
            failedParse: false,
          }
          slots.set(sessionId, item)
        }
        // Even if the user cancels their local wait, don't re-upload an
        // ambiguous committed transfer. An explicit retry polls this file.
        const meta = await item.transfer.catch(() => {
          throw new UploadNotice('未收到星途上传回执。请查明上传状态；需要重新上传时请移除卡片再选择。')
        })
        signal?.throwIfAborted()
        const id = meta.file_id
        if (!/^file_[A-Za-z\d_-]+$/.test(id)) throw new UploadNotice('星途返回的文件回执无效。')

        const retryFailedParse = item.failedParse
        item.failedParse = false
        let retryRequested = false
        let cursor = 0
        const deadline = performance.now() + PARSE_WAIT_MS
        let interval = 900
        while (performance.now() < deadline) {
          signal?.throwIfAborted()
          const state = await cpaWorkbenchApi.readFileEvents(id, cursor)
          signal?.throwIfAborted()
          if (state.file_id !== id || !Number.isSafeInteger(state.cursor) || state.cursor < cursor) {
            throw new UploadNotice('无法确认星途文件的解析状态。')
          }
          cursor = state.cursor
          if (state.snapshot.status === 'ready') {
            await verifyOwner()
            signal?.throwIfAborted()
            confirmed.set(id, sessionId)
            const ref = { attachmentId: id, name: meta.filename ?? name, bytes: meta.size_bytes ?? body.size }
            const value = size && mediaType
              ? { receiptId: id, image: { ...ref, mediaType, ...size } }
              : { receiptId: id, file: ref }
            return Response.json({ ok: true, value })
          }
          const { status, upgrade_status: repair } = state.snapshot
          if (status === 'failed' && repair !== 'queued' && repair !== 'running') {
            item.failedParse = true
            if (!retryFailedParse || retryRequested) {
              throw new UploadNotice('星途未能解析此文件。可以在卡片上重试解析，或换一份文件。')
            }
            retryRequested = true
            await cpaWorkbenchApi.retryFile(id)
            item.failedParse = false
          }
          await pause(signal, interval)
          interval = Math.min(interval * 1.5, 4_000)
        }
        throw new UploadNotice('解析仍未确认完成。可重试查看同一文件的状态，不会重新上传。')
      } catch (error) {
        signal?.throwIfAborted()
        return Response.json({
          ok: false,
          error: {
            code: 'gateway/internal',
            message: error instanceof UploadNotice ? error.message : '暂时无法确认星途文件状态，请重试。',
            details: {},
          },
        })
      }
    },
  }
}
