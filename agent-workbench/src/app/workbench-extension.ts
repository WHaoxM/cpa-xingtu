import { createCareerDeliverablesFactory } from '../features/deliverables/career-panel'
import { createExecutionFactory } from '../features/execution/run-panel'
import { registerReferenceDock } from '../features/resources/reference-dock'
import { registerWorkbenchBrand } from '../features/branding/mascot'
import { makeGlowCloud } from '../features/branding/glow-cloud'
import type { makeCpaBridge } from '../integration/cpa/connection'
import type { ReactRuntime, SlotContext } from '../integration/harness/slots'
import { reflectWorkbenchSelection } from './site-handoff'

export const workbenchExtensionId = '@cpa/harness-workbench'

export function createWorkbenchFactory(ownerId: string, bridge: ReturnType<typeof makeCpaBridge>) {
  const career = createCareerDeliverablesFactory({ ownerId, verifyOwner: bridge.verifyOwner, watchRun: bridge.watchRun })
  const execution = createExecutionFactory(bridge)
  return (require: (id: string) => unknown) => {
    const panels = [career(require), execution(require)]
    const react = require('react') as ReactRuntime
    const { createElement: h } = react
    const WelcomeSprite = makeGlowCloud(react)
    const { Button, IconChevronLeftOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives') as {
      Button: unknown; IconChevronLeftOutlineRegular: unknown
    }
    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight', 'uiSession'],
      apply(ctx: SlotContext & { uiSession: { adapter: { current: Parameters<typeof reflectWorkbenchSelection>[0] } } }) {
        registerWorkbenchBrand(ctx, react)
        const welcomeMark = 'conversation.hero.brand.mark'
        ctx.effect(() => ctx.slots.inject(welcomeMark, () => ctx.slots.register(
          { name: welcomeMark, id: 'cpa-glow-cloud' }, WelcomeSprite,
        )), 'Xingtu welcome sprite')
        for (const panel of panels) panel.apply(ctx)
        registerReferenceDock(ctx, react, Button, bridge.resourceHandoff, id =>
          ctx.uiSession.adapter.current.getSnapshot().key === id && bridge.hasSession(id))
        ctx.effect(() => reflectWorkbenchSelection(ctx.uiSession.adapter.current, bridge.hasSession), 'CPA route selection')
        const footer = 'sidebar.footer.action'
        ctx.effect(() => ctx.slots.inject(footer, () => ctx.slots.register(
          { name: footer, id: 'cpa-return-home' },
          ({ wide }: { wide: boolean }) => h(Button, {
            variant: 'ghost', size: 'sm', title: '返回星途首页', 'aria-label': '返回星途首页',
            icon: h(IconChevronLeftOutlineRegular, { 'aria-hidden': true }),
            onClick: () => window.top?.location.assign('/app/dashboard'),
          }, wide ? '返回星途首页' : null),
        )), 'CPA workbench return')
      },
    }
  }
}
