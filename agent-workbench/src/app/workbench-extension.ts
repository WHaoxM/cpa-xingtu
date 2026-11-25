import { createCareerDeliverablesFactory } from '../features/deliverables/career-panel'
import { createExecutionFactory } from '../features/execution/run-panel'
import type { makeCpaBridge } from '../integration/cpa/connection'
import type { SlotContext } from '../integration/harness/slots'

export const workbenchExtensionId = '@cpa/harness-workbench'

export function createWorkbenchFactory(ownerId: string, bridge: ReturnType<typeof makeCpaBridge>) {
  const career = createCareerDeliverablesFactory({ ownerId, verifyOwner: bridge.verifyOwner, watchRun: bridge.watchRun })
  const execution = createExecutionFactory(bridge)
  return (require: (id: string) => unknown) => {
    const panels = [career(require), execution(require)]
    return {
      inject: ['slots', 'sidebarRightTabs', 'sidebarRight'],
      apply(ctx: SlotContext) {
        for (const panel of panels) panel.apply(ctx)
      },
    }
  }
}
