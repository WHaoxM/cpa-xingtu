// Pinned Harness module-table and slot contracts. Reuse the original
// shell's React singleton, control components and session tab lifecycle.
export type ReactRuntime = {
  createElement(type: unknown, props: object | null, ...children: unknown[]): unknown
  useState<T>(initial: T): [T, (set: T | ((old: T) => T)) => void]
  useEffect(effect: () => void | (() => void), dependencies: readonly unknown[]): void
  useId(): string
  useRef<T>(initial: T): { current: T }
}

export type SessionSeat = { sessionId?: string }
export type TabActions = { bindCommands(commands: { refresh(): void }): () => void }
export type TabSeat = SessionSeat & {
  useTabInfo(): { tab: { visible: boolean; actions: TabActions } }
}

type SlotBody<P> = (props: P) => unknown
export type SlotContext = {
  effect(register: () => () => void, name: string): void
  slots: {
    inject(slot: string, install: () => () => void): () => void
    register<P>(descriptor: { name: string; id?: string; key?: string }, body: SlotBody<P>): () => void
  }
  sidebarRightTabs: {
    register(definition: { id: string; kind: string; title(): string }): () => void
  }
  sidebarRight: {
    mounted: { getSnapshot(): string | undefined }
    openTab(kind: string): void
  }
}

export function registerSessionTab(
  ctx: SlotContext, id: string, kind: string, title: string,
  header: SlotBody<SessionSeat>, body: SlotBody<TabSeat>,
) {
  const headerSlot = 'conversation.session.header.utilities'
  const tabSlot = 'sidebar.right.pane.tab'
  ctx.effect(() => ctx.sidebarRightTabs.register({ id, kind, title: () => title }), `${id}: tab`)
  ctx.effect(() => ctx.slots.inject(headerSlot, () => ctx.slots.register({ name: headerSlot, id }, header)), `${id}: action`)
  ctx.effect(() => ctx.slots.inject(tabSlot, () => ctx.slots.register({ name: tabSlot, key: id }, body)), `${id}: content`)
}
