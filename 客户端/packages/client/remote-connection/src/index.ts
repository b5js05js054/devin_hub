/** Owner-approved remote login, separate from session-limited paired-client sharing. */
import { Context, Service } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-web-app'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import z from '@deepseek-ai/schemastery'
import { LoginTickets } from './login-tickets.ts'
import { RemoteBrowserAuth } from './remote-auth.ts'
import { registerRoutes } from './routes.ts'
import { PairingRequests } from './pairing-requests.ts'
import { registerPairingRoutes } from './pairing-routes.ts'
import type { PairingDecision, PairingDecisionResult, PairingRequestId, PairingRequestsValue } from './pairing-types.ts'
import type { RemoteConnectionStatus, RemoteLoginId, RemoteLoginState, RemoteLoginTicket } from './types.ts'
export type * from './types.ts'

/** Deployment choices for short-lived browser login. */
export interface Config {
  /** Advertised HTTP(S) directory; defaults to webApp's announcement or the listener origin. */
  publicUrl?: string
  /** Fixed browser-session lifetime in days. Default: 30. */
  cookieMaxAgeDays?: number
  /** One-use QR invitation lifetime in milliseconds. Default: 120000. */
  ticketLifetimeMs?: number
  /** Owner status refresh interval in milliseconds. Default: 1000. */
  pollIntervalMs?: number
  /** Anonymous pairing capacity, lifetime, and cadence. */
  pairing?: { requestTtlMs?: number; maxRequests?: number; requestIntervalMs?: number; pollIntervalMs?: number; requestTimeoutMs?: number }
}

declare module '@deepseek-ai/cordis' { interface Context { remoteConnection: RemoteConnection } }

/** Short-lived QR login and a separate reusable general-token shortcut. */
export default class RemoteConnection extends TypertRemoteService {
  static inject = ['connection', 'connection.authentication', 'webServer', 'credentials']
  static Config = z.object({
    publicUrl: z.string(), cookieMaxAgeDays: z.natural().min(1).default(30),
    ticketLifetimeMs: z.natural().min(1).max(2_147_483_647).default(120_000), pollIntervalMs: z.natural().min(1).default(1000),
    pairing: z.object({ requestTtlMs: z.natural().min(1).default(300_000), maxRequests: z.natural().min(1).default(32),
      requestIntervalMs: z.natural().min(1).default(1000), pollIntervalMs: z.natural().min(1).default(2000), requestTimeoutMs: z.natural().min(1).default(10000) }),
  })
  private readonly tickets = new LoginTickets()
  private readonly pairing: PairingRequests
  private readonly lifetime = new AbortController()
  private closed = false
  private readonly owner: Context

  /** @param ctx - authenticated Connection, persistent credentials, and HTTP carrier. @param config - deployment policy. */
  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'remoteConnection')
    this.owner = ctx
    this.rootURL()
    this.pairing = new PairingRequests({
      requestTtlMs: config.pairing?.requestTtlMs ?? 300_000, maxRequests: config.pairing?.maxRequests ?? 32,
      requestIntervalMs: config.pairing?.requestIntervalMs ?? 1000, pollIntervalMs: config.pairing?.pollIntervalMs ?? 2000,
    })
    ctx.effect(() => () => { this.closed = true; this.lifetime.abort(); this.tickets.dispose(); this.pairing.clear() }, 'remote-connection: invitations')
  }

  /** Initialize the signing key before publishing anonymous exchanges. */
  async [Service.init](): Promise<void> {
    const ctx = this.owner
    const auth = await RemoteBrowserAuth.create(ctx.credentials, this.config.cookieMaxAgeDays ?? 30)
    if (this.closed) return
    const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
    ctx['connection.authentication'].register({ authenticate: request =>
      !this.closed && auth.isAuthenticated(request, ctx.webServer.protocol === 'https:') ? { peer, purpose: 'browser' } : undefined })
    registerPairingRoutes(ctx, this.pairing, this.lifetime, request => auth.createSessionCookie(request, ctx.webServer.protocol === 'https:'), this.config.pairing?.requestTimeoutMs ?? 10_000)
    registerRoutes(ctx, this.lifetime, {
      root: () => this.rootURL(), consume: token => !this.closed && this.tickets.consume(token),
      issueCookie: request => auth.createSessionCookie(request, ctx.webServer.protocol === 'https:'),
    }, this.config.pairing?.requestTimeoutMs ?? 10_000)
  }

  /**
   * Read the clean access address and one invitation state without its secret.
   * @param id - invitation identity, or null for deployment status.
   * @returns address and state for the authenticated owner.
   */
  @Remote status(id: RemoteLoginId | null): RemoteConnectionStatus { this.requireOwner(); return this.snapshot(id) }

  /** @returns one single-use QR invitation, replacing any previous invitation. */
  @Remote create(): RemoteLoginTicket { this.requireOwner(); return this.tickets.create(this.rootURL(), this.config.ticketLifetimeMs ?? 120_000) }

  /** @returns general token login URL, only when that independent provider is mounted. */
  @Remote loginUrl(): string {
    this.requireOwner()
    if (this.owner.get('authenticationToken') === undefined) throw new RemoteError('remote-connection/token-unavailable', 'Token login is not enabled for this Host.', {})
    return this.owner.connection.authenticatedUrl(this.rootURL())
  }

  /** @param id - invitation being cancelled. @returns final invitation state, including used after a winning redemption. */
  @Remote cancel(id: RemoteLoginId): RemoteLoginState { this.requireOwner(); this.tickets.cancel(id); return this.tickets.state(id) }

  /**
   * Read pending applicant codes without their private credentials.
   * @param signal - current Remote call cancellation.
   * @returns pending requests and their minimum refresh cadence.
   */
  @Remote pairingRequests(signal: AbortSignal): PairingRequestsValue {
    this.requireOwner()
    signal.throwIfAborted()
    return { requests: this.pairing.list(), pollIntervalMs: this.config.pairing?.pollIntervalMs ?? 2000 }
  }

  /**
   * Commit the first owner decision for one displayed applicant code.
   * @param id - applicant identity selected after comparing the displayed code.
   * @param decision - allow or deny full owner access.
   * @returns the committed decision or unavailable after cancellation or expiry.
   */
  @Remote decidePairing(id: PairingRequestId, decision: PairingDecision): PairingDecisionResult {
    this.requireOwner()
    return this.pairing.decide(id, decision)
  }

  private requireOwner(): void {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') throw new RemoteError('remote-connection/owner-required', 'Only an authenticated owner can authorize browser access.', {})
    if (this.closed) throw new RemoteError('remote-connection/disposed', 'Remote login is no longer available.', {})
  }

  private snapshot(id: RemoteLoginId | null): RemoteConnectionStatus {
    const url = this.rootURL()
    const root = new URL(url)
    const trusted = this.owner.connection.isTrusted({ headers: { host: root.host, origin: root.origin } })
    return { url, availability: trusted ? 'available' : 'untrusted-host', loginUrlAllowed: trusted && this.owner.get('authenticationToken') !== undefined,
      ticket: this.tickets.state(id), pollIntervalMs: this.config.pollIntervalMs ?? 1000 }
  }

  private rootURL(): string {
    const url = new URL(this.config.publicUrl ?? this.owner.get('webApp')?.getAdvertisedUrl() ?? this.owner.webServer.getOrigin())
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new TypeError('Remote access address must be a clean HTTP(S) directory URL')
    if (!url.pathname.endsWith('/')) url.pathname += '/'
    return url.href
  }
}
