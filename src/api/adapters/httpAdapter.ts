import { getApiBaseUrl } from '../config'
import { getAccountCsrfToken } from '../auth'
import { ApiError, toFriendlyApiError, type ApiEnvelope } from '../types'

type Query = Record<string, string | number | boolean | undefined | null>

async function fetchJson(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { credentials: 'include', ...init })
  } catch (err) {
    throw toFriendlyApiError(err)
  }
}

function buildUrl(path: string, query?: Query): string {
  let url: URL
  if (path.startsWith('http://') || path.startsWith('https://')) {
    url = new URL(path)
  } else {
    const base = getApiBaseUrl()
    const normalized = path.startsWith('/') ? path : `/${path}`
    if (base) {
      url = new URL(`${base}${normalized}`)
    } else {
      // same-origin → Vite dev proxy（或同源部署）
      url = new URL(normalized, typeof window !== 'undefined' ? window.location.origin : 'http://localhost')
    }
  }
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue
      url.searchParams.set(k, String(v))
    }
  }
  return url.toString()
}

async function parse<T>(res: Response): Promise<ApiEnvelope<T>> {
  const text = await res.text().catch(error => { throw toFriendlyApiError(error) })
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  if (!res.ok) {
    const msg =
      typeof body === 'object' && body && 'error' in body
        ? String((body as { error: unknown }).error)
        : res.status === 502 || res.status === 503 || res.status === 504
          ? '后端暂时不可用（网关/代理错误），请确认服务已启动后重试。'
          : `HTTP ${res.status}`
    throw new ApiError(msg, res.status, body, 'http')
  }
  return (body ?? { success: true }) as ApiEnvelope<T>
}

export async function httpGet<T = unknown>(
  path: string, query?: Query, extraHeaders?: Record<string, string>, signal?: AbortSignal,
): Promise<ApiEnvelope<T>> {
  const res = await fetchJson(buildUrl(path, query), {
    method: 'GET',
    headers: { Accept: 'application/json', ...extraHeaders },
    signal,
  })
  return parse<T>(res)
}

/** Authenticated native SSE. Cursor is advanced by the consumer only after apply. */
export async function httpSubscribe<T>(path:string, after:number, signal:AbortSignal,
  apply:(value:T)=>Promise<void>|void, ready?:()=>void):Promise<void>{
  const response=await fetchJson(buildUrl(path,{after_seq:after}),{
    headers:{Accept:'text/event-stream'},signal,
  })
  if(!response.ok){await parse(response);throw new Error('会话订阅不可用')}
  if(!response.body||!response.headers.get('content-type')?.includes('text/event-stream'))
    throw new Error('服务器没有返回会话事件流')
  ready?.()
  const reader=response.body.getReader(),decoder=new TextDecoder()
  let buffer=''
  try{
    while(true){
      const {done,value}=await reader.read().catch(error => { throw toFriendlyApiError(error) })
      if(done)return
      buffer=(buffer+decoder.decode(value,{stream:true})).replace(/\r\n/g,'\n')
      let boundary:number
      while((boundary=buffer.indexOf('\n\n'))>=0){
        const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2)
        if(frame.startsWith(':'))continue
        const lines=frame.split('\n'),kind=lines.find(row=>row.startsWith('event:'))?.slice(6).trim()
        const data=lines.filter(row=>row.startsWith('data:')).map(row=>row.slice(5).trimStart()).join('\n')
        if(kind==='closed'){
          const reason=data?JSON.parse(data)?.reason:''
          throw new ApiError('会话订阅已关闭，请重新核对登录与连接状态',
            reason==='authorization_changed'?401:reason==='session_changed'?409:503,{reason},'http')
        }
        if(kind==='conversation'&&data)await apply(JSON.parse(data) as T)
      }
      if(buffer.length>1024*1024)throw new Error('会话事件超过读取上限，已停止应用')
    }
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}

export async function httpSend<T = unknown>(
  method: 'POST' | 'PUT' | 'DELETE' | 'PATCH',
  path: string,
  body?: unknown,
  query?: Query,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal,
): Promise<ApiEnvelope<T>> {
  const csrfToken = await getAccountCsrfToken()
  const res = await fetchJson(buildUrl(path, query), {
    method,
    signal,
    headers: {
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}),
      ...extraHeaders,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  return parse<T>(res)
}

export async function httpPost<T = unknown>(path: string, body?: unknown, query?: Query) {
  return httpSend<T>('POST', path, body, query)
}

export async function httpDelete<T = unknown>(path: string, query?: Query) {
  return httpSend<T>('DELETE', path, undefined, query)
}

/** multipart/form-data — do not set Content-Type (browser sets boundary) */
export async function httpFormPost<T = unknown>(
  path: string,
  form: FormData,
  query?: Query,
): Promise<ApiEnvelope<T>> {
  const csrfToken = await getAccountCsrfToken()
  const res = await fetchJson(buildUrl(path, query), {
    method: 'POST',
    headers: { Accept: 'application/json', ...(csrfToken ? { 'X-CSRFToken': csrfToken } : {}) },
    body: form,
  })
  return parse<T>(res)
}
