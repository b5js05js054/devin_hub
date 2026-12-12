/** Anonymous credential exchanges before the authenticated application is served. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionTrustRequest } from '@deepseek-ai/dsh-client-connection'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { loginPage } from './login-page.ts'

interface Routes {
  readonly root: () => string
  readonly consume: (secret: string) => boolean
  readonly issueCookie: (request: ConnectionTrustRequest) => string | undefined
}
const HEADERS = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff' }

/**
 * Serve anonymous login without replacing the authenticated frontend or Token exchange.
 * @param ctx - owning plugin with Connection and HTTP carrier.
 * @param lifetime - cancelled before in-flight bodies are drained.
 * @param routes - secret consumer and independent session issuer.
 * @param timeoutMs - complete anonymous request deadline.
 */
export function registerRoutes(ctx: Context, lifetime: AbortController, routes: Routes, timeoutMs: number): void {
  ctx.on('webserver/request', async (request, response, next) => {
    const url = new URL(request.url ?? '/', 'http://remote.invalid')
    if (url.pathname !== '/' || url.searchParams.has('token')) { await next(); return }
    const qr = url.searchParams.getAll('login').length === 1 && url.searchParams.get('login') === 'qr'
    if (!ctx.connection.isTrusted(request)) { response.writeHead(403, HEADERS); response.end(); return }
    if (!qr && ('peer' in ctx.connection.admit(request) || (request.method !== 'GET' && request.method !== 'HEAD'))) { await next(); return }
    if (qr && new URL(`${new URL(routes.root()).protocol}//${request.headers.host}`).host !== new URL(routes.root()).host) { response.writeHead(403, HEADERS); response.end(); return }
    if (request.method === 'GET' || request.method === 'HEAD') {
      response.writeHead(qr ? 200 : 401, { ...HEADERS, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" })
      response.end(request.method === 'HEAD' ? undefined : loginPage({ tokenLoginEnabled: ctx.get('authenticationToken') !== undefined, requestTimeoutMs: timeoutMs }))
      return
    }
    if (request.method !== 'POST' || request.headers['content-type']?.split(';', 1)[0] !== 'text/plain') { response.writeHead(400, HEADERS); response.end(); return }
    const body = await readBody(request, response, 43, lifetime.signal, timeoutMs)
    if (body === undefined || response.destroyed) return
    if (!/^[A-Za-z0-9_-]{43}$/u.test(body)) { response.writeHead(400, HEADERS); response.end(); return }
    if (!routes.consume(body)) { response.writeHead(410, HEADERS); response.end(); return }
    const cookie = routes.issueCookie(request)
    if (cookie === undefined) { response.writeHead(403, HEADERS); response.end(); return }
    response.writeHead(204, { ...HEADERS, 'set-cookie': cookie })
    response.end()
  })
}

/**
 * Read a bounded anonymous body and stop work on deadline, disconnect, or plugin withdrawal.
 * @param request - incoming transport request.
 * @param response - response used for local rejection.
 * @param maxBytes - hard body bound.
 * @param lifetime - owning plugin lifetime.
 * @param timeoutMs - whole-body deadline.
 * @returns UTF-8 text, or undefined once a rejection owns the response.
 */
export function readBody(request: IncomingMessage, response: ServerResponse, maxBytes: number,
  lifetime: AbortSignal, timeoutMs: number): Promise<string | undefined> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0, settled = false
    const finish = (text: string | undefined, status?: number): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      request.off('data', onData); request.off('end', onEnd); request.off('error', onError); response.off('close', onClose)
      lifetime.removeEventListener('abort', onAbort)
      if (status !== undefined && !response.destroyed) { response.writeHead(status, { ...HEADERS, connection: 'close' }); response.end(); request.destroy() }
      resolve(text)
    }
    const onData = (bytes: Buffer): void => {
      size += bytes.byteLength
      if (size > maxBytes) finish(undefined, 413)
      else chunks.push(bytes)
    }
    const onEnd = (): void => { finish(Buffer.concat(chunks, size).toString('utf8')) }
    const onError = (): void => { finish(undefined, 400) }
    const onClose = (): void => { finish(undefined) }
    const onAbort = (): void => { finish(undefined, 503) }
    const timer = setTimeout(() => { finish(undefined, 408) }, timeoutMs)
    timer.unref()
    request.on('data', onData); request.once('end', onEnd); request.once('error', onError); response.once('close', onClose)
    lifetime.addEventListener('abort', onAbort, { once: true })
    if (lifetime.aborted) onAbort()
  })
}
