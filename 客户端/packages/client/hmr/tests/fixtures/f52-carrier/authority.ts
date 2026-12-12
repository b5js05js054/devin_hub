/** Test credential adapter backed by real Connection-owned Peers. */
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { PairedPrincipal, PairId } from '@deepseek-ai/dsh-experimental-paired-client/src/types'

declare module '@deepseek-ai/cordis' {
  interface Context { f52Authority: FixtureAuthority }
}

/** Owns credentials independently of the HMR and HTTP carrier fibers. */
export default class FixtureAuthority extends Service {
  static inject = ['connection', 'connection.authentication']
  private readonly owner
  private accepted = true

  /** @param ctx - scope providing the real Connection and authentication registry. */
  constructor(ctx: Context) {
    super(ctx, 'f52Authority')
    this.owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    const principal: PairedPrincipal = { kind: 'paired-browser', device: 'f52-paired-device' as PairId }
    const guest = ctx.connection.createPeer({ principal })
    ctx['connection.authentication'].register({ authenticate: (request) => {
      const credential = request.headers instanceof Headers
        ? request.headers.get('authorization')
        : request.headers.authorization
      if (credential === 'Bearer f52-owner' && this.accepted) return this.owner
      if (credential === 'Bearer f52-guest') return guest
      return undefined
    } })
  }

  /** Stop admitting an otherwise live Peer, as an expired credential provider does. */
  expire(): void { this.accepted = false }

  /** Dispose the admitted owner Peer without unloading the carrier. */
  revoke(): Promise<void> { return this.owner.dispose() }
}
