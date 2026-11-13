type SenderTextEditor = {
  getText(): string
  reset(options?: { clearHistory?: boolean }): Promise<void>
  setText(text: string): Promise<void>
  chatEditor?: { isComposition: boolean }
  chatElement?: { richText: HTMLElement }
  nextTick?(): Promise<void>
}

type SenderWrapper = {
  getSender(): SenderTextEditor | null
} | null | undefined

/** Serialize reactive draft writes through XSender's asynchronous editor API. */
export class ComposerDraftSynchronizer {
  private revision = 0
  private queue: Promise<void> = Promise.resolve()
  private targetText: string | null = null
  private clearing = false
  private compositionWaitResolver: (() => void) | null = null

  schedule(
    resolveSender: () => SenderWrapper,
    desiredText: string,
    isCurrent: (text: string) => boolean,
    reconcileAfterComposition?: (actualText: string) => void,
    canPreserveComposedText?: () => boolean,
  ): Promise<void> {
    const revision = ++this.revision
    this.resolveCompositionWait()
    this.queue = this.queue.catch(() => undefined).then(async () => {
      if (revision !== this.revision || !isCurrent(desiredText)) return
      const editor = resolveSender()?.getSender()
      if (!editor) return
      if (!await this.waitForCompositionEnd(editor, revision, desiredText, isCurrent, reconcileAfterComposition, canPreserveComposedText)) return
      if (revision !== this.revision || !isCurrent(desiredText) || editor.getText() === desiredText) return

      this.targetText = desiredText
      this.clearing = true
      try {
        try {
          await editor.reset({ clearHistory: true })
        } finally {
          this.clearing = false
        }
        if (revision !== this.revision || !isCurrent(desiredText)) return
        if (!await this.waitForCompositionEnd(editor, revision, desiredText, isCurrent, reconcileAfterComposition, canPreserveComposedText)) return
        if (revision !== this.revision || !isCurrent(desiredText)) return
        // reset() clears synchronously, then yields to animation frames. If
        // the user typed while it was yielding, preserve that text instead of
        // appending the old reactive draft to it.
        const liveText = editor.getText()
        if (liveText && liveText !== desiredText) {
          if (canPreserveComposedText?.() !== false) return
          // If the composing text belongs to a different owner/session than
          // the requested draft, discard it rather than carrying it across
          // the identity boundary.
          this.clearing = true
          try {
            await editor.reset({ clearHistory: true })
          } finally {
            this.clearing = false
          }
          if (revision !== this.revision || !isCurrent(desiredText)) return
          if (!await this.waitForCompositionEnd(editor, revision, desiredText, isCurrent, reconcileAfterComposition, canPreserveComposedText)) return
          if (revision !== this.revision || !isCurrent(desiredText)) return
          const clearedText = editor.getText()
          if (clearedText && clearedText !== desiredText) return
        }
        if (desiredText) await editor.setText(desiredText)
      } finally {
        this.targetText = null
        this.clearing = false
      }
    })
    return this.queue
  }

  flush(): Promise<void> {
    return this.queue
  }

  cancel(): void {
    this.revision++
    this.targetText = null
    this.clearing = false
    this.resolveCompositionWait()
  }

  shouldIgnoreChange(actualText: string): boolean {
    return this.targetText !== null && (
      actualText === this.targetText || (this.clearing && actualText === '')
    )
  }

  private async waitForCompositionEnd(
    editor: SenderTextEditor,
    revision: number,
    desiredText: string,
    isCurrent: (text: string) => boolean,
    reconcileAfterComposition?: (actualText: string) => void,
    canPreserveComposedText?: () => boolean,
  ): Promise<boolean> {
    while (editor.chatEditor?.isComposition) {
      const target = editor.chatElement?.richText
      if (!target) return false

      await new Promise<void>(resolve => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          target.removeEventListener('compositionend', finish)
          if (this.compositionWaitResolver === finish) this.compositionWaitResolver = null
          resolve()
        }
        this.compositionWaitResolver = finish
        target.addEventListener('compositionend', finish, { once: true })
        if (!editor.chatEditor?.isComposition) finish()
      })

      if (revision !== this.revision || !isCurrent(desiredText)) return false
      // XSender updates its model on animation frames after the DOM input
      // event. Read only after those turns, then reconcile the committed IME
      // text before deciding whether the queued draft is still current.
      await editor.nextTick?.()
      await editor.nextTick?.()
      if (revision !== this.revision || !isCurrent(desiredText)) return false
      if (canPreserveComposedText?.() !== false) reconcileAfterComposition?.(editor.getText())
      if (revision !== this.revision || !isCurrent(desiredText)) return false
    }
    return true
  }

  private resolveCompositionWait(): void {
    const resolve = this.compositionWaitResolver
    this.compositionWaitResolver = null
    resolve?.()
  }
}
