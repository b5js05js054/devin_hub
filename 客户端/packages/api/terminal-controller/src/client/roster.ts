/** Reference-counted observation of one Session's authoritative terminal inventory. */
import type { ClientRemote, RemoteStream } from '@deepseek-ai/dsh-api-gateway/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WebTerminalInfo } from '../types.ts'
import type { TerminalRemote } from './model.ts'
import type { TerminalInventory, TerminalRosterState } from './inventory.ts'

/** A stable source whose subscribers share one reconnecting metadata stream. */
export class TerminalRoster {
  /** Bare observable consumed through renderer-made hooks. */
  readonly state: ObservableSnapshot<TerminalRosterState>
  private stream: RemoteStream<WebTerminalInfo[]> | undefined
  private watchers = 0
  private disposed = false
  private readonly releasing = new Set<Promise<void>>()

  /**
   * @param sessionId - Session observed without activating its Agent.
   * @param inventory - sole metadata owner, also used by terminal views.
   * @param gateway - existing reconnecting stream factory.
   * @param remote - generated terminal namespace.
   * @param committed - reconcile consumers after a complete Host roster commits.
   */
  constructor(
    private readonly sessionId: SessionId,
    private readonly inventory: TerminalInventory,
    private readonly gateway: Pick<ClientRemote, '$stream'>,
    private readonly remote: TerminalRemote,
    private readonly committed: () => void,
  ) {
    this.state = {
      getSnapshot: () => inventory.roster.getSnapshot(),
      subscribe: (listener) => {
        const unsubscribe = inventory.roster.subscribe(listener)
        this.watchers++
        if (this.watchers === 1 && !this.disposed) this.start()
        let released = false
        return () => {
          if (released) return
          released = true
          unsubscribe()
          if (--this.watchers === 0) this.stop()
        }
      },
    }
  }

  /** Whether a renderer currently requires this Session's observation. */
  get observing(): boolean { return this.watchers > 0 && !this.disposed }

  /** Replace a failed or disconnected observation; no effect without subscribers. */
  retry(): void {
    if (!this.observing) return
    this.stop()
    this.start()
  }

  /**
   * Release metadata observation without closing any terminal.
   * @returns after active and previously released streams settle.
   */
  async dispose(): Promise<void> {
    this.disposed = true
    this.stop()
    await Promise.all(this.releasing)
  }

  private start(): void {
    this.inventory.observation('pending')
    const stream = this.gateway.$stream<WebTerminalInfo[]>({
      name: 'Browser terminal roster',
      open: signal => this.remote.watch(this.sessionId, signal),
      ended: () => new RemoteError('terminal/unavailable', 'Terminal roster ended', {}),
      carrierFailed: () => { if (this.stream === stream) this.inventory.observation('disconnected') },
    })
    this.stream = stream
    void this.consume(stream)
  }

  private stop(): void {
    const previous = this.stream
    this.stream = undefined
    if (previous === undefined) return
    this.inventory.observation('pending')
    const releasing = previous.dispose().finally(() => { this.releasing.delete(releasing) })
    this.releasing.add(releasing)
  }

  private async consume(stream: RemoteStream<WebTerminalInfo[]>): Promise<void> {
    try {
      for await (const item of stream) {
        if (this.stream !== stream || item.signal.aborted || !this.observing) return
        this.inventory.commit(item.value)
        item.accept()
        this.committed()
      }
    } catch (error) {
      if (this.stream === stream && this.observing) {
        this.inventory.observation('failed', error instanceof Error ? error.message : String(error))
      }
    }
  }
}
