import { cpaWorkbenchApi, type CareerAnalysis, type CareerAnalysisPage } from '../../integration/cpa/session-api'
import { registerSessionTab, type ReactRuntime, type SessionSeat, type SlotContext, type TabActions, type TabSeat } from '../../integration/harness/slots'

const careerDeliverablesId = 'cpa-career-deliverables'
const tabKind = 'cpa-career-deliverables'
const tabTitle = '职业成果'

type Boundary = {
  ownerId: string
  verifyOwner(): Promise<void>
  watchRun(sessionId: string, invalidate: () => void): () => void
}

const sessionPattern = /^session_[a-f0-9]{12}$/
const analysisPattern = /^market_[a-f0-9]{32}$/
const statuses = {
  generating: '正在生成',
  completed: '已完成',
  partial: '部分结果',
  incomplete: '未完成',
} satisfies Record<CareerAnalysis['status'], string>

function sourceLink(value: string | null) {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return /^(https?):$/.test(url.protocol) && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

function explorationLink(item: CareerAnalysis) {
  const args = new URLSearchParams({ view: 'exploration', role: item.role, market_analysis_id: item.analysis_id })
  return `/app/student/career-analysis?${args}`
}

export function createCareerDeliverablesFactory(boundary: Boundary) {
  return (require: (id: string) => unknown) => {
    const { createElement: h, useEffect, useState } = require('react') as ReactRuntime
    const { Button } = require('@deepseek-ai/dsh-client-ui-primitives') as { Button: unknown }

    function entry(item: CareerAnalysis, retry: () => void, busy: boolean) {
      const result = item.result
      return h('article', { key: item.analysis_id, className: 'cpa-career-entry' },
        h('div', { className: 'cpa-career-entry-heading' },
          h('h3', null, [item.role, item.region].filter(Boolean).join(' · ') || '职业市场分析'),
          h('span', { className: 'cpa-career-state' }, statuses[item.status] ?? '状态待确认'),
        ),
        item.question ? h('p', null, item.question) : null,
        item.status === 'partial'
          ? h('p', { className: 'cpa-career-muted' }, '这份分析仅有部分结果，请结合标注的限制和来源阅读。')
          : null,
        result
          ? h('details', null,
            h('summary', null, '查看分析结果'),
            // Plain text preserves the record without making report content
            // an HTML, remote image, or Host-local file authority.
            h('div', { className: 'cpa-career-answer' }, result.analysis),
            result.sources.length ? h('h4', null, '参考来源') : null,
            result.sources.length ? h('ul', null, ...result.sources.map((source, index) => {
              const href = sourceLink(source.url)
              const label = source.title || `来源 ${index + 1}`
              return h('li', { key: index },
                href ? h('a', { href, target: '_blank', rel: 'noopener noreferrer' }, label) : label,
                source.published_at ? h('span', { className: 'cpa-career-muted' }, ` · ${source.published_at}`) : null,
              )
            })) : null,
            analysisPattern.test(item.analysis_id)
              ? h('a', { href: explorationLink(item), target: '_top' }, '在职业探索中使用这份分析')
              : null,
          )
          : null,
        item.status === 'incomplete' && item.retryable && analysisPattern.test(item.analysis_id)
          ? h(Button, { variant: 'outline', size: 'sm', onClick: retry, disabled: busy }, busy ? '正在提交…' : '重新生成')
          : null,
      )
    }

    function CareerView({ sessionId, visible, actions }: { sessionId: string; visible: boolean; actions: TabActions }) {
      const [view, setView] = useState<CareerAnalysisPage | null>(null)
      const [readError, setReadError] = useState(false)
      const [retryError, setRetryError] = useState(false)
      const [pending, setPending] = useState<string | null>(null)
      const [revision, setRevision] = useState(0)
      const refresh = () => { setRevision(value => value + 1) }
      useEffect(() => actions.bindCommands({ refresh }), [actions])
      useEffect(() => {
        if (!visible) {
          setView(null)
          return
        }
        let stopped = false
        let timer: ReturnType<typeof setTimeout> | undefined
        const read = async () => {
          try {
            await boundary.verifyOwner()
            if (stopped) return
            const page = await cpaWorkbenchApi.readCareerAnalyses(sessionId)
            await boundary.verifyOwner()
            if (stopped) return
            setView(page)
            setReadError(false)
            if (page.items.some(item => item.status === 'generating')) timer = setTimeout(() => { void read() }, 3000)
          } catch {
            if (stopped) return
            setView(null)
            setReadError(true)
          }
        }
        const stopWatch = boundary.watchRun(sessionId, refresh)
        const recheck = () => {
          if (document.visibilityState === 'visible') {
            setView(null)
            refresh()
          }
        }
        document.addEventListener('visibilitychange', recheck)
        void read()
        return () => {
          stopped = true
          clearTimeout(timer)
          stopWatch()
          document.removeEventListener('visibilitychange', recheck)
        }
      }, [sessionId, visible, revision])

      async function retry(item: CareerAnalysis) {
        if (!visible || pending || !item.retryable || !analysisPattern.test(item.analysis_id)) return
        setPending(item.analysis_id)
        setRetryError(false)
        // Same existing retry key namespace as the CPA result page. A network
        // error or document refresh does not mint a new business task.
        const keyName = `market-retry:${boundary.ownerId}:${sessionId}:${item.analysis_id}`
        try {
          await boundary.verifyOwner()
          let key = sessionStorage.getItem(keyName)
          if (!key) {
            key = `retry_${crypto.randomUUID().replace(/-/g, '')}`
            sessionStorage.setItem(keyName, key)
          }
          await cpaWorkbenchApi.retryCareerAnalysis(sessionId, item.analysis_id, key)
          sessionStorage.removeItem(keyName)
          setView(null)
          refresh()
        } catch {
          setRetryError(true)
          refresh()
        } finally {
          setPending(null)
        }
      }

      return h('section', { className: 'cpa-career-panel', 'aria-label': '本次会话的职业成果' },
        h('div', { className: 'cpa-career-panel-heading' },
          h('h2', null, tabTitle),
          h(Button, { variant: 'ghost', size: 'sm', onClick: refresh }, '重新读取'),
        ),
        readError ? h('p', { role: 'status' }, '暂时无法读取本会话的职业成果。') : null,
        !readError && !view ? h('p', { role: 'status' }, '正在读取本会话的职业成果…') : null,
        view?.items.length === 0 ? h('p', { className: 'cpa-career-muted' }, '这次会话还没有职业市场分析。') : null,
        ...(view?.items.map(item => entry(item, () => { void retry(item) }, pending !== null)) ?? []),
        view?.has_more ? h('p', { className: 'cpa-career-muted' }, '这里只显示最近的职业分析记录。') : null,
        retryError ? h('p', { role: 'status' }, '尚未确认重新生成请求的结果。可重新读取后，再试同一项。') : null,
      )
    }

    return {
      apply(ctx: SlotContext) {
        const Header = ({ sessionId }: SessionSeat) => sessionId && sessionPattern.test(sessionId)
          ? h(Button, {
            variant: 'toolbar', size: 'sm', onClick: () => {
              if (ctx.sidebarRight.mounted.getSnapshot() === sessionId) ctx.sidebarRight.openTab(tabKind)
            },
          }, tabTitle)
          : null
        const Panel = ({ sessionId, useTabInfo }: TabSeat) => {
          const { tab } = useTabInfo()
          if (!sessionId || !sessionPattern.test(sessionId)) return null
          return h(CareerView, { key: sessionId, sessionId, visible: tab.visible, actions: tab.actions })
        }
        registerSessionTab(ctx, careerDeliverablesId, tabKind, tabTitle, Header, Panel)
      },
    }
  }
}
