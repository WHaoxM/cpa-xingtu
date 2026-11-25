import { currentAccount } from '../../../src/api/auth'
import { makeCpaConnection } from '../integration/cpa/connection'

type BootRow = { id: string; url: string }
type WorkbenchWindow = Window & {
  __DSH_BOOT__?: { entries: BootRow[] }
  __DSH_TRANSPORT__?: {
    rpc: ReturnType<typeof makeCpaConnection>
    loadBundle: (url: string) => Promise<void>
  }
}

function createStaticBundleLoader(entries: BootRow[]) {
  const local = new URL('.', document.baseURI)
  const advertised = new Map<string, string>()
  const prefixes: string[] = []
  for (const { id, url } of entries) {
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
  // The document is same-origin with the rest of Xingtu. Its static assets
  // convey no authority: use the existing authenticated request and fail
  // explicitly if this is opened as an anonymous or unavailable session.
  await currentAccount()
  const app = window as WorkbenchWindow
  const graph = app.__DSH_BOOT__
  if (!graph?.entries.length) throw new Error('缺少锁定版本的工作台启动清单。')
  if (app.__DSH_TRANSPORT__ !== undefined) throw new Error('工作台传输已重复初始化。')
  app.__DSH_TRANSPORT__ = {
    rpc: makeCpaConnection(),
    loadBundle: createStaticBundleLoader(graph.entries),
  }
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
