/** One authenticated reader: immutable Peer identity, byte-limited protocol and Gateway dispatch. */
import type { Context } from '@deepseek-ai/cordis'
import type { Peer } from '@deepseek-ai/dsh-host-authentication'
import type {} from '@deepseek-ai/dsh-api-gateway'
import { remoteErrorOf, RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { identityKeyOf, parseRelayFrame } from '@deepseek-ai/dsh-experimental-liveshare-protocol'
import type { ShareViewerPrincipal } from '../types.ts'

/** Trusted transport's per-reader endpoint; never serialized or handed to another reader. */
export interface ViewerConnection {
  readonly peer: Peer
  /**
   * Dispatch a complete frame with the actor bound at connection time.
   * @param text - complete request frame.
   * @param signal - cancellation of this transport request.
   * @returns bounded JSON response; failures contain stable codes and no private Host details.
   */
  exchange(text: string, signal?: AbortSignal): Promise<string>
  /** End the Peer and every open request. Idempotent. */
  close(): Promise<void>
}

/** Reader implementation owned by exactly one live grant. */
export class Reader implements ViewerConnection {
  private readonly streams = new Map<number, { iterator: AsyncIterator<unknown>; lifetime: AbortController; busy: boolean }>()
  /**
   * @param ctx - owning Host.
   * @param peer - fixed reader identity.
   * @param principal - the grant generation.
   * @param maxBytes - full frame limit.
   * @param maxStreams - maximum simultaneously open streams for this reader.
   * @param live - current grant check.
   * @param released - remove this reader from its grant.
   */
  constructor(
    private readonly ctx: Context,
    readonly peer: Peer,
    private readonly principal: ShareViewerPrincipal,
    private readonly maxBytes: number,
    private readonly maxStreams: number,
    private readonly live: () => boolean,
    private readonly released: () => void,
  ) {}

  async exchange(text: string, signal?: AbortSignal): Promise<string> {
    if (Buffer.byteLength(text, 'utf8') > this.maxBytes) return this.answer(1, 413, failure('liveshare/frame-too-large'))
    const frame = parseRelayFrame(text)
    if (frame === undefined) return this.answer(1, 400, failure('liveshare/frame-invalid'))
    try {
      if (!this.live() || this.peer.signal.aborted || identityKeyOf(frame.actor) !== identityKeyOf(this.principal.actor))
        throw denied('reader-revoked')
      const body = frame.body
      if (!record(body)) return this.answer(frame.id, 400, failure('liveshare/request-invalid'))
      if (body.op === 'stream-next' || body.op === 'stream-cancel') {
        const stream = typeof body.id === 'number' ? this.streams.get(body.id) : undefined
        if (!stream) throw denied('stream-not-owned')
        if (body.op === 'stream-cancel') {
          this.streams.delete(Number(body.id))
          stream.lifetime.abort()
          await stream.iterator.return?.()
          return this.answer(frame.id, 200, { ok: true })
        }
        if (stream.busy) throw denied('stream-next-in-flight')
        stream.busy = true
        try {
          const value = await stream.iterator.next()
          if (!this.live() || this.closed()) throw denied('reader-revoked')
          if (value.done) this.streams.delete(Number(body.id))
          return this.answer(frame.id, 200, { ok: true, value })
        } finally { stream.busy = false }
      }
      if ((body.op !== 'call' && body.op !== 'stream-open') || typeof body.endpoint !== 'string' || !record(body.args))
        return this.answer(frame.id, 400, failure('liveshare/request-invalid'))
      if (body.op === 'stream-open') {
        if (typeof body.id !== 'number' || !Number.isSafeInteger(body.id) || body.id <= 0
          || this.streams.has(body.id) || this.streams.size >= this.maxStreams) throw denied('stream-limit')
        if (body.endpoint !== 'session/follow') throw denied('stream-not-permitted')
        const lifetime = new AbortController()
        const stream = await this.ctx.typertGateway.stream({ namespace: 'session', method: 'follow', args: body.args,
          peer: this.peer, signal: AbortSignal.any([lifetime.signal, this.peer.signal]) })
        if (!this.live() || this.closed()) throw denied('reader-revoked')
        this.streams.set(body.id, { iterator: stream[Symbol.asyncIterator](), lifetime, busy: false })
        return this.answer(frame.id, 200, { ok: true })
      }
      const endpoint = body.endpoint === 'session/prompt' ? 'liveshareShares/prompt'
        : body.endpoint === 'session/cancel' ? 'liveshareShares/cancel' : body.endpoint
      const parts = endpoint.split('/')
      if (parts.length !== 2 || !parts[0] || !parts[1]) return this.answer(frame.id, 400, failure('liveshare/request-invalid'))
      const value = await this.ctx.typertGateway.invoke({ namespace: parts[0], method: parts[1], args: body.args,
        peer: this.peer, signal: signal === undefined ? this.peer.signal : AbortSignal.any([signal, this.peer.signal]) })
      if (!this.live() || this.closed()) throw denied('reader-revoked')
      return this.answer(frame.id, 200, { ok: true, ...(value === undefined ? {} : { value }) })
    } catch (error) {
      if (!this.live() || this.closed())
        return this.answer(frame.id, 403, failure('remote-access/denied'))
      const remote = remoteErrorOf(error)
      if (remote !== undefined) return this.answer(frame.id, remote.code === 'remote-access/denied' ? 403 : 400,
        { ok: false, error: { code: remote.code, message: remote.message, details: remote.details } })
      this.ctx.logger.error('LiveShare reader request failed; no success was reported.', error)
      return this.answer(frame.id, 500, failure('gateway/internal'))
    }
  }

  async close(): Promise<void> {
    this.released()
    const streams = [...this.streams.values()]
    this.streams.clear()
    for (const stream of streams) stream.lifetime.abort()
    await this.peer.dispose()
    await Promise.all(streams.map(async (stream) => { await stream.iterator.return?.() }))
  }

  private closed(): boolean { return this.peer.signal.aborted }

  private answer(id: number, status: number, body: unknown): string {
    const encoded = JSON.stringify({ type: 'share-rpc-res', id, status, body })
    return Buffer.byteLength(encoded, 'utf8') <= this.maxBytes ? encoded
      : JSON.stringify({ type: 'share-rpc-res', id, status: 413, body: failure('liveshare/frame-too-large') })
  }
}

/**
 * Refuse a LiveShare operation using the ordinary Gateway access failure.
 * @param reason - stable refusal reason.
 * @returns a typed access failure without private paths or credentials.
 */
export function denied(reason: string): RemoteError<'remote-access/denied'> {
  return new RemoteError('remote-access/denied', 'LiveShare access denied. Ask the owner for a new grant.', { action: 'liveshare', reason })
}
function failure(code: string) { return { ok: false, error: { code, message: 'LiveShare request failed. Check the grant and reconnect.', details: {} } } }
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }
