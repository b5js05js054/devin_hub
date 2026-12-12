/** Anonymous pairing endpoints; source checks never establish an authenticated owner. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { z } from 'zod'
import type { PairingRequestId } from './pairing-types.ts'
import type { PairingRequests } from './pairing-requests.ts'
import { readBody } from './routes.ts'

const input = z.object({ id: z.uuid(), secret: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) }).strict()
const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }
type Operation = 'request' | 'status' | 'cancel'

/**
 * Mount bounded applicant requests; plugin withdrawal aborts and joins in-flight bodies.
 * @param ctx - scope owning Connection and the HTTP listener.
 * @param requests - private request pool for this activation.
 * @param lifetime - activation cancellation, shared with QR exchange.
 * @param issueCookie - independent Remote credential issuer.
 * @param timeoutMs - whole-body deadline for anonymous input.
 */
export function registerPairingRoutes(ctx: Context, requests: PairingRequests, lifetime: AbortController,
  issueCookie: (request: ConnectionTrustRequest) => string | undefined, timeoutMs: number): void {
  const pending = new Set<Promise<void>>()
  ctx.effect(function* () {
    for (const operation of ['request', 'status', 'cancel'] as const) {
      yield ctx.webServer.register({ kind: 'exact', path: `/pairing/${operation}`,
        async handler(request, response) {
          const task = handle(ctx, requests, lifetime.signal, issueCookie, timeoutMs, operation, request, response)
          pending.add(task)
          try { await task } finally { pending.delete(task) }
        },
      })
    }
    yield async () => { lifetime.abort(); requests.clear(); await Promise.allSettled([...pending]) }
  })
}

async function handle(ctx: Context, requests: PairingRequests, lifetime: AbortSignal,
  issueCookie: (request: ConnectionTrustRequest) => string | undefined, timeoutMs: number,
  operation: Operation, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!ctx.connection.isTrusted(request)) { send(response, 403, { status: 'invalid' }); return }
  if (lifetime.aborted) { send(response, 503, { status: 'unavailable' }); return }
  if (request.method !== 'POST') { send(response, 405, { status: 'invalid' }, { allow: 'POST' }); return }
  if (request.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') { send(response, 400, { status: 'invalid' }); return }
  const text = await readBody(request, response, 1024, lifetime, timeoutMs)
  if (text === undefined || response.destroyed) return
  let value: unknown
  try { value = JSON.parse(text) } catch (_invalidJson) { send(response, 400, { status: 'invalid' }); return }
  const parsed = input.safeParse(value)
  if (!parsed.success) { send(response, 400, { status: 'invalid' }); return }
  const credential = { id: parsed.data.id as PairingRequestId, secret: parsed.data.secret }
  const authority = new URL(`${ctx.webServer.protocol}//${request.headers.host}`).origin
  if (operation === 'request') {
    const address = request.socket.remoteAddress
    const sourceIp = address?.startsWith('::ffff:') === true ? address.slice(7) : address ?? null
    const ticket = requests.create(authority, sourceIp, credential)
    if (ticket === undefined) send(response, 429, { status: 'busy' })
    else send(response, 200, ticket)
    return
  }
  try {
    const result = requests.poll(credential.id, credential.secret, authority, operation === 'cancel', () => issueCookie(request))
    if (result.status === 'completed') send(response, 200, { status: 'completed' }, { 'set-cookie': result.cookie })
    else send(response, result.status === 'slow-down' ? 429 : result.status === 'unavailable' ? 503 : 200, result)
  } catch (_cookieIssueFailed) {
    ctx.logger.warn('Remote pairing credential could not be issued; the applicant can retry the same request')
    send(response, 503, { status: 'unavailable' })
  }
}

function send(response: ServerResponse, status: number, body: object, extra: Record<string, string> = {}): void {
  response.writeHead(status, { ...headers, ...extra })
  response.end(JSON.stringify(body))
}
