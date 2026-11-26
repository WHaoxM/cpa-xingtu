import { currentAccount } from '../../../src/api/auth'
import { UserRole } from '../../../src/types/user'
import { makeCpaBridge } from '../integration/cpa/connection'
import { cpaWorkbenchApi } from '../integration/cpa/session-api'
import { workbenchExtensionId, createWorkbenchFactory } from './workbench-extension'
import { readWorkbenchReference } from './site-handoff'

type BootRow = { id: string; url: string }
type WorkbenchWindow = Window & {
  __DSH_BOOT__?: { entries: BootRow[] }
  __DSH_TRANSPORT__?: {
    rpc: ReturnType<typeof makeCpaBridge>['rpc']
    loadBundle: (url: string) => Promise<void>
  }
  __DSH_FILE_UPLOAD__?: ReturnType<typeof makeCpaBridge>['fileUpload']
  __ModuleLoader__?: {
    mode: 'queue' | 'live'
    load(entry: { id: string; factory: ReturnType<typeof createWorkbenchFactory> }): void
  }
}

function createStaticBundleLoader(entries: BootRow[]) {
  const local = new URL('.', document.baseURI)
  const advertised = new Map<string, string>()
  const prefixes: string[] = []
  for (const { id, url } of entries) {
    if (id === workbenchExtensionId && url === 'cpa-entry.js') continue // already queued; not a classic script
    if (!/^@deepseek-ai\/dsh-[a-z\d-]+$/.test(id)) throw new Error('原版工作台的插件身份无效。')
    const path = `plugins/${id}/client.js`
    advertised.set(new URL(url, local).href, path)
    advertised.set(new URL(path, local).href, path)
    prefixes.push(new URL(`plugins/${id}/`, local).href)
  }
  return async (reference: string) => {
    const url = new URL(reference, local)
    let source = advertised.get(url.href)
    if (source === undefined) {
      const prefix = prefixes.find(candidate => url.href.startsWith(candidate))
      const chunk = prefix === undefined ? '' : url.href.slice(prefix.length)
      if (!prefix || !/^client\.(?!node(?:\.|$))[\w.-]+\.js\?rev=[a-f\d]+$/.test(chunk)) {
        throw new Error('原版工作台请求了未发布的插件资源。')
      }
      source = url.href
    }
    await new Promise<void>((resolve, reject) => {
      const element = document.createElement('script')
      element.src = new URL(source, local).href
      element.onload = () => { element.remove(); resolve() }
      element.onerror = () => { element.remove(); reject(new Error('无法加载原版工作台插件。')) }
      document.head.append(element)
    })
  }
}

async function start() {
  document.body.classList.add('cpa-xingtu-workbench')
  // The document is same-origin with the rest of Xingtu. Its static assets
  // convey no authority: use the existing authenticated request and fail
  // explicitly if this is opened as an anonymous or unavailable session.
  const account = await currentAccount()
  if (account.role !== UserRole.STUDENT) throw new Error('此入口仅对星途学生账号开放。')
  const params = new URLSearchParams(location.search)
  const requested = params.get('session_id')
  const one = (name: string) => {
    const values = params.getAll(name)
    return values.length > 1 ? values : values[0]
  }
  const reference = readWorkbenchReference(one('task_id'), one('resource_uri'))
  if (reference === null) throw new Error('业务资料链接无效。')
  let initialSession: string | undefined
  if (requested) {
    if (!/^session_[A-Za-z\d_-]{1,96}$/.test(requested)) throw new Error('会话标识错误。')
    // The pinned navigation service checks the server-owned list when it
    // restores dsh.sessions.current. Seed only a session that the current
    // principal has independently read, never an arbitrary URL value.
    await cpaWorkbenchApi.readInputs(requested)
    initialSession = requested
    localStorage.setItem('dsh.sessions.current', JSON.stringify({ sessionId: requested }))
  }
  const app = window as WorkbenchWindow
  const graph = app.__DSH_BOOT__
  if (!graph?.entries.length) throw new Error('缺少锁定版本的工作台启动清单。')
  if (!graph.entries.some(row => row.id === workbenchExtensionId && row.url === 'cpa-entry.js') ||
      app.__ModuleLoader__?.mode !== 'queue') {
    throw new Error('缺少原版插件注册器或星途工作台扩展。')
  }
  if (app.__DSH_TRANSPORT__ !== undefined || app.__DSH_FILE_UPLOAD__ !== undefined) {
    throw new Error('工作台传输已重复初始化。')
  }
  const bridge = makeCpaBridge(account.id, initialSession, reference)
  app.__DSH_TRANSPORT__ = {
    rpc: bridge.rpc,
    loadBundle: createStaticBundleLoader(graph.entries),
  }
  app.__DSH_FILE_UPLOAD__ = bridge.fileUpload
  app.__ModuleLoader__.load({
    id: workbenchExtensionId,
    factory: createWorkbenchFactory(account.id, bridge),
  })
  const path = document.querySelector<HTMLScriptElement>('script[data-shell]')?.dataset.shell
  if (!path || !/^\.\/assets\/[a-zA-Z\d_.-]+\.js$/.test(path)) throw new Error('缺少原版工作台入口。')
  await import(/* @vite-ignore */ new URL(path, document.baseURI).href)
}

void start().catch(() => {
  const root = document.getElementById('root')
  if (!root) return
  const notice = document.createElement('p')
  notice.setAttribute('role', 'alert')
  notice.textContent = '暂时无法进入工作台。请确认已登录星途、服务可用，然后刷新重试。'
  root.replaceChildren(notice)
})
