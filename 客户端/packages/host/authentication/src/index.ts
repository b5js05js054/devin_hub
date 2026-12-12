/** Scoped Host credential verification, independent of transport trust and token formats. */
import { Context, Service } from '@deepseek-ai/cordis'
import { Peer } from './peer.ts'
import type { PeerOptions } from './peer.ts'
import type { AuthenticationIdentity, AuthenticationProvider, AuthenticationRegistry, AuthenticationRequest } from './types.ts'
import type { PeerScope } from '@deepseek-ai/dsh-typert-protocol'
export { Peer } from './peer.ts'
export type { PeerOptions } from './peer.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context { 'connection.authentication': Authentication }
}

/** Credential providers register on the calling fiber and withdraw when that fiber unloads. */
export class Authentication extends Service implements AuthenticationRegistry {
  private readonly providers = new Set<AuthenticationProvider>()
  private closed = false

  /** @param ctx - owning authentication scope. */
  constructor(ctx: Context) {
    super(ctx, 'connection.authentication')
    ctx.effect(() => () => { this.closed = true; this.providers.clear() }, 'host-authentication: providers')
  }

  /**
   * Register an ordered verifier. Exceptions fail closed and are reported without request headers.
   * @param provider - verifier owning its secret and admitted Peer.
   * @returns disposer removing the verifier; caller-fiber disposal also removes it.
   */
  register(provider: AuthenticationProvider): () => Promise<void> {
    return this.ctx.effect(() => {
      if (this.closed) throw new Error('Host authentication is disposed')
      this.providers.add(provider)
      return () => { this.providers.delete(provider) }
    }, 'host-authentication: verifier')
  }

  /**
   * Verify credentials without applying Host/Origin policy.
   * @param request - current carrier request.
   * @returns the first accepted live Peer and purpose, defaulting old verifiers to browser, or a fail-closed 401.
   */
  authenticate(request: AuthenticationRequest): AuthenticationIdentity | { rejection: 401 } {
    if (this.closed || request.signal?.aborted || request.socket?.destroyed) return { rejection: 401 }
    for (const provider of [...this.providers]) {
      let accepted: PeerScope | AuthenticationIdentity | undefined
      try { accepted = provider.authenticate(request) }
      catch (_verificationFailed) { this.ctx.logger.warn('Host credential verification failed; request remains unauthenticated') }
      if (this.closed || request.signal?.aborted || request.socket?.destroyed) return { rejection: 401 }
      if (accepted === undefined) continue
      const identity: AuthenticationIdentity = 'peer' in accepted ? accepted : { peer: accepted }
      if (this.providers.has(provider) && !identity.peer.signal.aborted) {
        return { peer: identity.peer, purpose: identity.purpose ?? 'browser' }
      }
    }
    return { rejection: 401 }
  }

  /**
   * Create a Peer owned by the requesting plugin scope.
   * @param options - immutable principal and event participation.
   * @returns independently disposable Peer.
   */
  createPeer(options: PeerOptions): Peer { return new Peer(this.ctx, options) }
}
export default Authentication
