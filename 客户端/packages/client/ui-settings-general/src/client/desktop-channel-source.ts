/** Shell-confirmed feed preferences and selection feedback, without a second persistence path. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { DesktopChannelBridge, DesktopChannelStatus, DesktopUpdateChannel } from '../types.ts'

/** One operation result, retained outside the Settings panel until its toast finishes. */
export interface DesktopChannelSnapshot {
  readonly status?: DesktopChannelStatus
  readonly operation: 'loading' | 'selecting' | 'idle'
  readonly failed: boolean
  readonly notice?: { readonly sequence: number; readonly outcome: 'applied' | 'unchanged' | 'cancelled' | 'failed' }
}

/** One plugin-owned observer for the optional isolated Desktop feed API. */
export class DesktopChannelSource {
  /** Renderer-bound observation; channel values are never optimistic. */
  readonly store = createSnapshotStore<DesktopChannelSnapshot>({ operation: 'loading', failed: false })
  private live = true
  private sequence = 0

  /** @param bridge - Main-process feed preferences, with no change subscription. */
  constructor(private readonly bridge: DesktopChannelBridge) {
    void this.read()
  }

  private async read(): Promise<void> {
    try {
      const status = await this.bridge.status()
      if (this.live) this.store.set({ ...this.store.getSnapshot(), status, failed: false })
    } catch (_error) {
      // IPC rejection has no safe diagnostic to display or confirmed new preference.
      if (this.live) this.store.set({ ...this.store.getSnapshot(), failed: true })
    } finally {
      if (this.live) this.store.set({ ...this.store.getSnapshot(), operation: 'idle' })
    }
  }

  /**
   * Re-read preferences on explicit retry without submitting a channel.
   * @returns After the status read settles, or immediately while another operation owns the source.
   */
  async refresh(): Promise<void> {
    const current = this.store.getSnapshot()
    if (!this.live || current.operation !== 'idle') return
    this.store.set({ ...current, operation: 'loading' })
    await this.read()
  }

  /**
   * Request one feed and re-read the shell after its result, including rejected writes.
   * @param channel - Explicit user choice; the Client never grants Nightly eligibility.
   * @returns After the result and the following status read settle.
   */
  async select(channel: DesktopUpdateChannel): Promise<void> {
    const previous = this.store.getSnapshot()
    if (!this.live || previous.operation !== 'idle' || previous.failed || previous.status?.kind !== 'ready'
      || (channel === 'nightly' && !previous.status.unlocked)) return
    const { notice: _notice, ...current } = previous
    this.store.set({ ...current, operation: 'selecting' })
    let outcome: NonNullable<DesktopChannelSnapshot['notice']>['outcome']
    try {
      outcome = await this.bridge.select(channel)
    } catch (_error) {
      // The main process may have committed before the transport failed; never claim rollback.
      outcome = 'failed'
    }
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- dispose() can run during the await.
    if (!this.live) return
    this.store.set({ ...this.store.getSnapshot(), notice: { sequence: ++this.sequence, outcome } })
    await this.read()
  }

  /**
   * Retire only the operation result whose toast finished.
   * @param sequence - Result identity captured by the rendered toast.
   */
  dismissNotice(sequence: number): void {
    const state = this.store.getSnapshot()
    if (!this.live || state.notice?.sequence !== sequence) return
    const { notice: _notice, ...current } = state
    this.store.set(current)
  }

  /** Ignore pending IPC completions and stop new reads and selection requests. */
  dispose(): void { this.live = false }
}
