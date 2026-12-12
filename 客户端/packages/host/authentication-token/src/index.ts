/** General Host token exchange; never reads or accepts the Desktop private credential. */
import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-host-authentication'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { AuthenticationRequest, AuthenticationResponse, Peer } from '@deepseek-ai/dsh-host-authentication'
import type { PeerId } from '@deepseek-ai/dsh-typert-protocol'
import { BrowserAuth } from './browser-auth.ts'
import type { Config } from './types.ts'
export { BrowserAuth } from './browser-auth.ts'
export type { Config } from './types.ts'

declare module '@deepseek-ai/cordis' { interface Context { authenticationToken: TokenAuthentication } }

/** Persistent browser cookies and independent API operators for one Host activation. */
export class TokenAuthentication extends Service {
  static inject = ['credentials', 'connection.authentication']
  static Config = z.object({ cookieMaxAgeDays: z.natural().min(1).default(30) })
  readonly browserPeer: Peer
  private auth: BrowserAuth | undefined
  private readonly peers = new Map<PeerId, { peer: Peer; attached: boolean }>()
  private closed = false

  /** @param ctx - owner of credentials and verifier registry. @param config - cookie lifetime. */
  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'authenticationToken')
    this.browserPeer = ctx['connection.authentication'].createPeer({ principal: { kind: 'owner' } })
    ctx.effect(() => async () => {
      this.closed = true
      const peers = [...this.peers.values()]
      this.peers.clear()
      await Promise.all(peers.map(record => record.peer.dispose()))
    }, 'authentication-token: API peers')
  }

  /** Prepare the signing key before registering a verifier. */
  async [Service.init](): Promise<void> {
    this.auth = await BrowserAuth.create(this.ctx.root, this.ctx.credentials, this.config.cookieMaxAgeDays ?? 30)
    this.ctx['connection.authentication'].register({ authenticate: (request) => {
      if (this.closed) return undefined
      if (this.auth?.isAuthenticated(request, this.secure)) return { peer: this.browserPeer, purpose: 'browser' }
      const id = this.auth?.authenticateApi(request, this.secure)
      const peer = id === undefined ? undefined : this.peers.get(id)?.peer
      return peer === undefined ? undefined : { peer, purpose: 'api' }
    } })
  }

  private get secure(): boolean { return this.ctx.get('webServer')?.protocol === 'https:' }

  /**
   * Add the general process token to a clean URL; it is independent of Desktop's startup secret.
   * @param baseUrl - advertised application directory.
   * @returns reusable private login URL.
   */
  authenticatedUrl(baseUrl: string): string { return this.ready().authenticatedUrl(baseUrl) }

  /**
   * Exchange the general process token or verify its browser cookie.
   * @param request - trusted root request.
   * @param response - response owned when false is returned.
   * @returns whether the frontend may serve the index.
   */
  authorizeIndex(request: AuthenticationRequest, response: AuthenticationResponse): boolean {
    return this.ready().authorizeIndex(request, response, this.secure)
  }

  /**
   * Exchange the general token for one independent API operator.
   * @param request - trusted /connect request.
   * @param response - response completed by this operation.
   */
  authorizeConnect(request: AuthenticationRequest, response: AuthenticationResponse): void {
    this.ready().authorizeConnect(request, response, this.secure, (interactions) => {
      const peer = this.ctx['connection.authentication'].createPeer({ principal: { kind: 'owner' }, interactions })
      this.peers.set(peer.id, { peer, attached: false })
      return peer.id
    })
  }

  /**
   * Identify an API credential so it cannot authorize a browser index.
   * @param request - current request headers.
   * @returns whether this cookie carries an API operator identity.
   */
  isApi(request: AuthenticationRequest): boolean { return this.auth?.authenticateApi(request, this.secure) !== undefined }

  /**
   * Claim an API operator socket once; browser and unrelated provider Peers are not claimed.
   * @param id - already-admitted Peer identity.
   * @returns claim/release, conflict, or undefined for another provider's Peer.
   */
  claim(id: PeerId): { release: () => Promise<void> } | { rejection: 409 } | undefined {
    const record = this.peers.get(id)
    if (record === undefined) return undefined
    if (record.attached) return { rejection: 409 }
    record.attached = true
    let released: Promise<void> | undefined
    return { release: () => {
      if (released !== undefined) return released
      this.peers.delete(id)
      released = record.peer.dispose()
      return released
    } }
  }

  private ready(): BrowserAuth {
    if (this.closed || this.auth === undefined) throw new Error('Host token authentication is not available')
    return this.auth
  }
}
export default TokenAuthentication
