/** Host-only official DeepSeek request authentication. Secrets never cross RPC or enter logs. */
import { Context, Service } from '@deepseek-ai/cordis'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import type {} from '@deepseek-ai/dsh-deepseek-account'
import { launchEnvironmentOf } from '@deepseek-ai/dsh-launch-environment'
import { HarnessError, normalizeApiKey } from '@deepseek-ai/dsh-llm'
import type { DeepSeekAuthCandidate, DeepSeekAuthConnection, DeepSeekAuthKind, DeepSeekAuthRequest, DeepSeekAuthUnresolved, DeepSeekAuthorization } from './types.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' { interface Context { deepseekAuth: DeepSeekAuth } }

/** Stable classifications for official authentication failures. */
export type DeepSeekAuthErrorCode = 'DUPLICATE_CONNECTION' | 'INVALID_CREDENTIAL' | 'UNRESOLVED_CONNECTION' | 'ACCOUNT_REVOKED'

/** Classified failures never include the credential value. */
export class DeepSeekAuthError extends HarnessError {
  declare readonly code: DeepSeekAuthErrorCode
  /** @param message - safe diagnostic. @param code - machine classification. @param options - underlying cause. */
  constructor(message: string, code: DeepSeekAuthErrorCode, options?: ErrorOptions) {
    super(message, code, options)
    this.name = 'DeepSeekAuthError'
  }
}

const KEY = credentialRef('DEEPSEEK_API_KEY')
const OFFICIAL = 'https://api.deepseek.com'

/** Official account and API-key authorization selected separately for each request. */
export class DeepSeekAuth extends Service {
  private readonly connections = new Map<DeepSeekAuthKind, { route: string; read: () => DeepSeekAuthConnection }>()
  private accountLifetime = new AbortController()
  private closed = false

  /** @param ctx - Host context owning the service and account-withdrawal events. */
  constructor(ctx: Context) {
    super(ctx, 'deepseekAuth')
    ctx.on('deepseek-account/signed-out', () => {
      this.accountLifetime.abort(new DeepSeekAuthError('The DeepSeek account signed out during the request', 'ACCOUNT_REVOKED'))
      this.accountLifetime = new AbortController()
    })
    ctx.effect(() => () => {
      this.closed = true
      this.connections.clear()
      this.accountLifetime.abort(new DeepSeekAuthError('DeepSeek authentication was withdrawn', 'ACCOUNT_REVOKED'))
    }, 'deepseek-auth: credential lifetime')
  }

  /**
   * Connect one official provider deployment for its route; call inside the provider's effect.
   * @param kind - credential kind owned by the route.
   * @param route - provider route identifier.
   * @param connection - current endpoint and credential reference; throwing stops selection.
   * @returns disposer withdrawing only this connection.
   */
  connect(kind: DeepSeekAuthKind, route: string, connection: () => DeepSeekAuthConnection): () => void {
    if (this.closed || this.connections.has(kind)) throw new DeepSeekAuthError(`deepseek-auth: the ${kind} deployment is already connected or disposed`, 'DUPLICATE_CONNECTION')
    const entry = { route, read: connection }
    this.connections.set(kind, entry)
    return () => { if (this.connections.get(kind) === entry) this.connections.delete(kind) }
  }

  /**
   * Find the credential kind connected for a model route.
   * @param route - route identifier or undefined outside a conversation.
   * @returns connected kind, or undefined.
   */
  routeKind(route: string | undefined): DeepSeekAuthKind | undefined {
    for (const [kind, connection] of this.connections) if (connection.route === route) return kind
    return undefined
  }

  /**
   * Enumerate candidates without reading credentials or contacting a destination.
   * @param request - accepted kinds, billing selection, and destination.
   * @returns candidates and unresolved kinds, in billing order.
   */
  candidates(request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[] {
    if (this.closed) return []
    const billing = request.billing ?? 'auto'
    const route = this.routeKind(request.route)
    const order: DeepSeekAuthKind[] = billing !== 'auto' ? [billing]
      : route === 'account' ? ['account', 'api-key'] : route === 'api-key' ? ['api-key'] : ['api-key', 'account']
    return order.filter(kind => request.accepts.includes(kind)).flatMap(kind => this.candidate(kind, request))
  }

  /**
   * Resolve the first configured credential; lookup and connection failures never fall through to another kind.
   * @param request - accepted kinds, billing selection, and destination.
   * @param signal - cancellation during lookup.
   * @returns authorization, or undefined while unconfigured.
   */
  async authorize(request: DeepSeekAuthRequest, signal?: AbortSignal): Promise<DeepSeekAuthorization | undefined> {
    signal?.throwIfAborted()
    for (const candidate of this.candidates(request)) {
      if ('unresolved' in candidate) throw new DeepSeekAuthError(`deepseek-auth: the ${candidate.kind} ${candidate.unresolved} does not resolve`, 'UNRESOLVED_CONNECTION', { cause: candidate.error })
      const result = await candidate.resolve(signal)
      if (result !== undefined) return result
    }
    return undefined
  }

  private candidate(kind: DeepSeekAuthKind, request: DeepSeekAuthRequest): (DeepSeekAuthCandidate | DeepSeekAuthUnresolved)[] {
    let connection: DeepSeekAuthConnection
    const connected = request.connections?.[kind] ?? this.connections.get(kind)
    const deployment = connected === undefined && kind === 'account'
    try {
      connection = connected === undefined
        ? { baseURL: deployment ? launchEnvironmentOf(this.ctx).get('DEEPSEEK_BASE_URL')?.value || OFFICIAL : OFFICIAL }
        : 'read' in connected ? connected.read() : connected
      const base = new URL(connection.baseURL)
      if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password) throw new Error('Deployment must be an HTTP(S) URL without embedded credentials')
    } catch (error) { return [{ kind, unresolved: deployment ? 'deployment' : 'connection', error }] }
    const base = new URL(connection.baseURL)
    let endpoint: URL
    try {
      if ('path' in request.destination) {
        const path = request.destination.path
        if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\')) return []
        endpoint = new URL(path, base.origin)
      } else endpoint = new URL(request.destination.url)
    } catch (_invalidDestination) { return [] }
    if (endpoint.origin !== base.origin || endpoint.username || endpoint.password || endpoint.hash) return []
    return [kind === 'api-key' ? this.apiKey(connection, endpoint.href, request) : this.account(endpoint.href)]
  }

  private apiKey(connection: DeepSeekAuthConnection, endpoint: string, request: DeepSeekAuthRequest): DeepSeekAuthCandidate {
    const reference = connection.reference ?? KEY
    return { kind: 'api-key', endpoint, reference,
      configured: async () => {
        const credentials = this.ctx.get('credentials')
        return !this.closed && (credentials === undefined ? Boolean(launchEnvironmentOf(this.ctx).get(reference)?.value) : (await credentials.describe(reference)).configured)
      },
      resolve: async (signal) => {
        signal?.throwIfAborted()
        const credentials = this.ctx.get('credentials')
        const raw = credentials === undefined ? launchEnvironmentOf(this.ctx).get(reference)?.value : (await credentials.resolve(reference))?.value
        signal?.throwIfAborted()
        if (this.closed || raw === undefined || raw.length === 0) return undefined
        const checked = normalizeApiKey(raw)
        if (!checked.ok) {
          const defect = checked.reason === 'empty' ? 'is blank' : 'contains characters no HTTP header can carry'
          throw new DeepSeekAuthError(`${connection.owner ?? request.consumer}: the API key resolved from ${reference} ${defect}; configure the raw key in the credential store`, 'INVALID_CREDENTIAL')
        }
        const headers: Record<string, string> = {}
        for (const header of request.apiKeyHeaders ?? ['authorization']) headers[header] = header === 'authorization' ? `Bearer ${checked.value}` : checked.value
        return { kind: 'api-key', endpoint, reference, headers }
      },
    }
  }

  private account(endpoint: string): DeepSeekAuthCandidate {
    return { kind: 'account', endpoint,
      configured: async () => !this.closed && (await this.ctx.get('deepseekAccount')?.resolveToken(endpoint)) !== undefined,
      resolve: async (signal) => {
        signal?.throwIfAborted()
        const lifetime = this.accountLifetime
        const account = this.ctx.get('deepseekAccount')
        const token = await account?.resolveToken(endpoint)
        signal?.throwIfAborted()
        if (this.closed || lifetime.signal.aborted || token === undefined || account === undefined) return undefined
        return { kind: 'account', endpoint, headers: { 'x-dsh-auth-token': token }, revoked: lifetime.signal,
          reject: async () => {
            try { await account.rejectToken(token) }
            catch (_credentialRemovalFailed) { this.ctx.logger.warn('DeepSeek account credential invalidation failed; the request remains rejected') }
          },
        }
      },
    }
  }
}
export default DeepSeekAuth
