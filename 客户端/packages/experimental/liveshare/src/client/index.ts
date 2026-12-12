/** Optional instance-local remote Session projection; revocation never retains an authorized view. */
import { Service, type Context } from '@deepseek-ai/cordis'
import { createSnapshotStore, type SnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { IdentityTriple } from '@deepseek-ai/dsh-experimental-liveshare-protocol'

/** Already-authenticated carrier provided by a deployment; not a browser-supplied identity assertion. */
export interface ViewerTransport {
  readonly actor: IdentityTriple
  readonly closed: AbortSignal
  /**
   * Exchange one complete JSON frame. The carrier owns network authentication and byte limits.
   * @param text - encoded request.
   * @param signal - caller cancellation.
   * @returns encoded Host response.
   */
  exchange(text: string, signal?: AbortSignal): Promise<string>
}

/** One authenticated join, provided by the carrier without exposing its credential to presentation code. */
export interface LiveshareViewer {
  readonly sessionId: SessionId
  readonly transport: ViewerTransport
}

/** One remote Session view; wire records remain opaque until the owning renderer interprets them. */
export type RemoteSessionView =
  | { readonly phase: 'opening' | 'closed'; readonly records: readonly unknown[] }
  | { readonly phase: 'live'; readonly header: Readonly<Record<string, unknown>>; readonly records: readonly unknown[]; readonly cursor: number }

/** Owned remote Session projection. Closing erases retained content and cancels its Host stream. */
export interface RemoteSessionProjection {
  readonly state: Pick<SnapshotStore<RemoteSessionView>, 'getSnapshot' | 'subscribe'>
  /** Settles after the first complete Host Session snapshot; rejects an initial refusal. */
  readonly ready: Promise<void>
  /** End this projection without closing other projections using the same transport. */
  close(): Promise<void>
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    liveshareClient: LiveshareClient
    /** Installed for one explicitly authenticated join; a closed transport never rejoins itself. */
    liveshareViewer: LiveshareViewer
  }
}

/** Data-layer owner for remote Session generations; contains no global active Session. */
class LiveshareClient extends Service {
  private readonly projections = new Set<Projection>()
  private streamId = 0

  /** @param ctx - browser plugin owner. */
  constructor(ctx: Context) {
    super(ctx, 'liveshareClient')
    ctx.effect(() => async () => { await Promise.all([...this.projections].map(projection => projection.close())) }, 'liveshare-client: projections')
  }

  /**
   * Open one separately owned remote projection.
   * @param transport - authenticated Relay or local loopback carrier.
   * @param sessionId - exact remote Session to project; Host admission still decides access.
   * @returns an observable view and lifecycle owned by this caller.
   */
  open(transport: ViewerTransport, sessionId: SessionId): RemoteSessionProjection {
    const projection = new Projection(transport, sessionId, ++this.streamId, () => this.projections.delete(projection))
    this.projections.add(projection)
    return projection
  }
}

class Projection implements RemoteSessionProjection {
  readonly state = createSnapshotStore<RemoteSessionView>({ phase: 'opening', records: [] })
  readonly ready: Promise<void>
  private readonly lifetime = new AbortController()
  private readonly done: Promise<void>
  private readonly closed: () => void
  private sequence = 0

  constructor(private readonly transport: ViewerTransport, private readonly sessionId: SessionId, private readonly streamId: number,
    private readonly released: () => void) {
    const first = Promise.withResolvers<void>()
    this.ready = first.promise
    this.closed = () => { this.lifetime.abort(); this.state.set({ phase: 'closed', records: [] }); this.released() }
    transport.closed.addEventListener('abort', this.closed, { once: true })
    if (transport.closed.aborted) this.closed()
    this.done = this.read(first).catch((error: unknown) => { first.reject(error) }).finally(() => {
      transport.closed.removeEventListener('abort', this.closed)
      this.closed()
    })
  }

  async close(): Promise<void> {
    this.closed()
    // Closing the Host iterator releases a pending read; other reader streams remain independent.
    try { await this.call({ op: 'stream-cancel', id: this.streamId }) }
    catch (_alreadyClosed) { /* Revoked/disconnected readers already released their Host stream. */ }
    await this.done
  }

  private async read(first: ReturnType<typeof Promise.withResolvers<void>>): Promise<void> {
    if (this.lifetime.signal.aborted) throw new Error('LiveShare reader closed before opening.')
    await this.call({ op: 'stream-open', id: this.streamId, endpoint: 'session/follow',
      args: { request: { address: { kind: 'session', sessionId: this.sessionId } } } })
    while (!this.lifetime.signal.aborted) {
      const item = await this.call({ op: 'stream-next', id: this.streamId })
      if (!record(item) || typeof item.done !== 'boolean') throw new Error('LiveShare stream response is invalid.')
      if (item.done) return
      if (this.ended()) return
      const frame = item.value
      if (!record(frame)) throw new Error('LiveShare Session frame is invalid.')
      if (frame.type === 'snapshot') {
        if (!record(frame.header) || frame.header.id !== this.sessionId || !Array.isArray(frame.records) || typeof frame.cursor !== 'number')
          throw new Error('LiveShare Session snapshot identifies another Session or is incomplete.')
        this.state.set({ phase: 'live', header: frame.header, records: frame.records, cursor: frame.cursor })
        first.resolve()
      } else {
        const state = this.state.getSnapshot()
        if (state.phase !== 'live') throw new Error('LiveShare Session increment preceded its snapshot.')
        this.state.set({ ...state, records: [...state.records, frame] })
      }
    }
  }

  private ended(): boolean { return this.lifetime.signal.aborted }

  private async call(body: object): Promise<unknown> {
    const id = ++this.sequence
    const text = await this.transport.exchange(JSON.stringify({ type: 'share-rpc', id, actor: this.transport.actor, body }))
    const frame: unknown = JSON.parse(text)
    if (!record(frame) || frame.type !== 'share-rpc-res' || frame.id !== id || !record(frame.body) || frame.body.ok !== true)
      throw new Error('LiveShare request refused. Ask the owner for a new grant and reconnect.')
    return frame.body.value
  }
}

function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }

/** Dependencies required by this optional browser half. */
export const inject: string[] = []

/**
 * Register the Client projection service; loading alone never contacts a remote Host.
 * @param ctx - browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.plugin(LiveshareClient)
  ctx.inject(['slots', 'locale', 'liveshareClient'], async (ui) => {
    const entry = await import('./ui.ts')
    await ui.plugin(entry)
  })
}
