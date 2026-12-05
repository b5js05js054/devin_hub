/** OAuth public-client grants for a user-selected loopback MCP endpoint. */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { credentialKey, type CredentialProvider, type CredentialRecord } from '@deepseek-ai/dsh-credentials'
import { discoverOAuthServerInfo, exchangeAuthorization, refreshAuthorization, startAuthorization, type AuthProvider } from '@modelcontextprotocol/client'
import { z } from 'zod'

const grantSchema = z.object({
  issuer: z.string(), resource: z.string(), tokenEndpoint: z.string(), revocationEndpoint: z.string().optional(),
  access: z.string().min(1), refresh: z.string().optional(), scope: z.string().optional(),
})
type Grant = z.infer<typeof grantSchema>

function readGrant(record: CredentialRecord | undefined): Grant | undefined {
  if (record === undefined) return undefined
  if (record.kind !== 'grant') throw new Error('invalid-grant')
  const parsed = grantSchema.safeParse(record.payload)
  if (!parsed.success) throw new Error('invalid-grant')
  return parsed.data
}

/** Parse a user-entered HTTP endpoint without resolving a hostname.
 * @param value User-entered MCP URL.
 * @returns Normalized endpoint on a literal loopback address.
 */
export function localEndpoint(value: string): URL {
  const url = new URL(value)
  if (!['127.0.0.1', '[::1]'].includes(url.hostname) || !['http:', 'https:'].includes(url.protocol)
    || url.username || url.password || url.search || url.hash || value.length > 2048) throw new Error('invalid-endpoint')
  return url
}

/** Pin every discovery, resource and token fetch to the selected origin, including after a redirect.
 * @param endpoint Selected MCP resource.
 * @param lifetime Connection generation lifetime.
 * @returns SDK-compatible fetch function.
 */
export function localFetch(endpoint: URL, lifetime: AbortSignal): typeof fetch {
  return async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input)
    if (url.origin !== endpoint.origin || url.username || url.password) throw new Error('foreign-endpoint')
    const deadline = new AbortController()
    const timer = setTimeout(() => deadline.abort(), 60_000)
    const source = init?.signal ?? (input instanceof Request ? input.signal : undefined)
    const signals = source ? [lifetime, deadline.signal, source] : [lifetime, deadline.signal]
    try {
      const response = await fetch(input, { ...init, signal: AbortSignal.any(signals), redirect: 'error', credentials: 'omit' })
      if (!response.headers.get('content-type')?.includes('text/event-stream')) timer.unref()
      else clearTimeout(timer)
      return response
    } catch (error) { clearTimeout(timer); throw error }
  }
}

/** A state-bound callback on an ephemeral port, closed on completion, expiry or disconnect. */
async function callback(state: string, signal: AbortSignal) {
  const result = Promise.withResolvers<URLSearchParams>()
  void result.promise.catch(() => undefined)
  const server = createServer((req, res) => {
    res.setHeader('cache-control', 'no-store')
    res.setHeader('referrer-policy', 'no-referrer')
    let url: URL
    try { url = new URL(req.url ?? '', 'http://127.0.0.1') } catch { res.writeHead(400).end(); return }
    const presented = Buffer.from(url.searchParams.get('state') ?? '')
    const expected = Buffer.from(state)
    if (req.method !== 'GET' || req.headers.host !== new URL(redirectUri).host || url.pathname !== '/callback'
      || url.searchParams.getAll('state').length !== 1 || presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
      res.writeHead(400).end(); return
    }
    const valid = url.searchParams.getAll('code').length === 1 && !!url.searchParams.get('code') && !url.searchParams.has('error') && url.searchParams.getAll('iss').length <= 1
    res.writeHead(valid ? 200 : 400, { 'content-type': 'text/plain; charset=utf-8', connection: 'close' })
      .end('Return to MCP connections. / 请返回 MCP 连接。')
    if (valid) result.resolve(url.searchParams)
    else result.reject(new Error('authorization-denied'))
    close()
  })
  function close() {
    signal.removeEventListener('abort', abort)
    server.close()
    server.closeIdleConnections()
  }
  function abort() {
    result.reject(new Error('cancelled')); close(); server.closeAllConnections()
  }
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('callback-unavailable')
  const redirectUri = 'http://127.0.0.1:' + String(address.port) + '/callback'
  signal.addEventListener('abort', abort, { once: true })
  if (signal.aborted) abort()
  return { redirectUri, response: result.promise, close }
}

/** Host-only credential owner for one endpoint and one pre-registered public client. */
export class LocalOAuth implements AuthProvider {
  private readonly key
  /** Fetch pinned to the selected issuer origin and connection lifetime. */
  readonly fetch: typeof fetch
  constructor(private readonly store: CredentialProvider, private readonly endpoint: URL, private readonly clientId: string, private readonly lifetime: AbortSignal) {
    const digest = createHash('sha256').update(JSON.stringify([endpoint.href, clientId])).digest('hex')
    this.key = credentialKey('mcp-client', 'connection-' + digest)
    this.fetch = localFetch(endpoint, lifetime)
  }

  async token() { return readGrant(await this.store.readRecord(this.key))?.access }

  async onUnauthorized() {
    const observed = await this.token()
    await this.store.modifyRecord(this.key, async record => {
      this.lifetime.throwIfAborted()
      const grant = readGrant(record)
      if (!grant?.refresh) throw new Error('authorization-required')
      if (grant.access !== observed) return undefined
      const info = await this.discover()
      if (grant.issuer !== info.issuer || grant.resource !== info.resource || grant.tokenEndpoint !== info.metadata.token_endpoint) throw new Error('issuer-changed')
      const tokens = await refreshAuthorization(info.issuer, { metadata: info.metadata, clientInformation: { client_id: this.clientId },
        resource: grant.resource, refreshToken: grant.refresh, fetchFn: this.fetch })
      if (tokens.token_type.toLowerCase() !== 'bearer' || (tokens.scope && tokens.scope.split(' ').some(scope => !grant.scope?.split(' ').includes(scope)))) throw new Error('grant-changed')
      this.lifetime.throwIfAborted()
      return { kind: 'grant', payload: { ...grant, access: tokens.access_token, refresh: tokens.refresh_token ?? grant.refresh,
        ...(tokens.scope !== undefined && { scope: tokens.scope }) } }
    })
  }

  private async discover() {
    const info = await discoverOAuthServerInfo(this.endpoint, { fetchFn: this.fetch })
    const metadata = info.authorizationServerMetadata
    if (!metadata || !metadata.code_challenge_methods_supported?.includes('S256')) throw new Error('pkce-required')
    const revocation = z.object({ revocation_endpoint: z.string().optional() }).parse(metadata).revocation_endpoint
    for (const raw of [metadata.issuer, metadata.authorization_endpoint, metadata.token_endpoint, revocation]) {
      if (raw && localEndpoint(raw).origin !== this.endpoint.origin) throw new Error('foreign-endpoint')
    }
    if (!metadata.authorization_endpoint || !metadata.token_endpoint) throw new Error('invalid-issuer')
    const resource = info.resourceMetadata?.resource ?? this.endpoint.href
    if (resource !== this.endpoint.href && resource !== this.endpoint.origin && resource !== this.endpoint.origin + '/') throw new Error('resource-mismatch')
    return { metadata, resource, issuer: metadata.issuer, revocation }
  }

  /** Start a bounded PKCE flow. Only the consent URL leaves the Host.
   * @returns The consent URL and completion promise.
   */
  async authorize(): Promise<{ url: string; done: Promise<void> }> {
    const info = await this.discover()
    const state = randomBytes(32).toString('base64url')
    const deadline = AbortSignal.any([this.lifetime, AbortSignal.timeout(300_000)])
    const listener = await callback(state, deadline)
    try {
      const clientInformation = { client_id: this.clientId }
      const flow = await startAuthorization(info.issuer, { metadata: info.metadata, clientInformation, redirectUrl: listener.redirectUri, state, resource: new URL(info.resource) })
      const done = listener.response.then(async params => {
        const tokens = await exchangeAuthorization(info.issuer, { metadata: info.metadata, clientInformation, authorizationCode: params.get('code')!,
          ...(params.has('iss') && { iss: params.get('iss')! }), codeVerifier: flow.codeVerifier, redirectUri: listener.redirectUri, resource: info.resource, fetchFn: this.fetch })
        if (tokens.token_type.toLowerCase() !== 'bearer') throw new Error('unsupported-token')
        await this.store.modifyRecord(this.key, async () => {
          deadline.throwIfAborted()
          return { kind: 'grant', payload: { issuer: info.issuer, resource: info.resource, tokenEndpoint: info.metadata.token_endpoint,
            ...(info.revocation && { revocationEndpoint: info.revocation }), access: tokens.access_token,
            ...(tokens.refresh_token && { refresh: tokens.refresh_token }), ...(tokens.scope && { scope: tokens.scope }) } }
        })
      }).finally(listener.close)
      void done.catch(() => undefined) // Cancellation may win before the connection receives this flow.
      return { url: flow.authorizationUrl.href, done }
    } catch (error) { listener.close(); throw error }
  }

  /** Revoke both stored tokens using RFC 7009 and always remove the local record.
   * @returns Whether the issuer acknowledged every token.
   */
  async revoke(): Promise<boolean> {
    const grant = readGrant(await this.store.readRecord(this.key))
    if (!grant) return true
    try {
      if (!grant.revocationEndpoint) return false
      let confirmed = true
      for (const [token, hint] of [[grant.refresh, 'refresh_token'], [grant.access, 'access_token']] as const) {
        if (!token) continue
        try {
          const response = await this.fetch(grant.revocationEndpoint, {
            method: 'POST', body: new URLSearchParams({ client_id: this.clientId, token, token_type_hint: hint }),
          })
          if (!response.ok) confirmed = false
          await response.body?.cancel()
        } catch {
          // A failed request leaves this token unconfirmed. The other token still needs its own request.
          confirmed = false
        }
      }
      return confirmed
    } finally { await this.store.deleteRecord(this.key) }
  }
}
