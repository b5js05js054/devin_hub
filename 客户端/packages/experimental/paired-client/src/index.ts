/** Optional pairing control on the authenticated Web API and a restricted guest page. */
import { readFile } from 'node:fs/promises'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type {} from '@deepseek-ai/dsh-session-query'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Pairings } from './pairings.ts'
import { GuestSockets } from './sockets.ts'

export const name = 'paired-client'
export const inject = ['connection', 'webServer', 'sessionQuery']
const route = '/paired-client'
const assets = [
  [route, 'index.html', 'text/html'],
  [route + '/guest.js', 'guest.js', 'text/javascript'],
  [route + '/style.css', 'style.css', 'text/css'],
] as const

function reply(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
}

/**
 * Register the two Web entry points within the optional plugin lifetime.
 * @param ctx - profile scope with the authenticated connection, Web listener and Session query.
 */
export async function apply(ctx: Context): Promise<void> {
  const pairs = new Pairings(principal => ctx.connection.createPeer({ principal, interactions: 'none' }), session => sockets.update(session))
  const sockets = new GuestSockets(ctx, pairs)
  ctx.effect(() => async () => { sockets.close(); await pairs.close() }, 'paired-client: connection lifetimes')
  ctx.effect(() => ctx.webServer.registerUpgrade({ path: route + '/socket', handler: (req, socket, head) => sockets.upgrade(req, socket, head) }), 'paired-client: guest socket')
  ctx.on('session/event', (session, event) => {
    if (event.surfaceOp) sockets.refresh(session.id)
  })
  for (const [path, filename, type] of assets) {
    const bytes = await readFile(new URL('../guest/' + filename, import.meta.url))
    ctx.effect(() => ctx.webServer.register({ kind: 'exact', path, handler(req, res) {
      if (req.method !== 'GET' || req.url?.includes('?')) { res.writeHead(400); res.end(); return }
      res.writeHead(200, {
        'Content-Type': type + '; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
      })
      res.end(bytes)
    } }), 'paired-client: ' + filename)
  }

  ctx.connection.fetch.register({ path: '/api/paired-client', methods: ['POST'], requestBody: 'buffered', async fetch(req) {
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') return reply(null, 415)
    const body = await req.text()
    if (body.length > 4096) return reply(null, 413)
    let data: Record<string, unknown>
    try { data = JSON.parse(body) } catch { return reply(null, 400) }
    if (!data || typeof data !== 'object' || typeof data.session !== 'string' || !data.session || data.session.length > 256) return reply(null, 400)
    const session = data.session as SessionId
    switch (data.op) {
      case 'status': return reply(pairs.status(session))
      case 'invite': {
        try {
          using cut = await ctx.sessionQuery.observeSession(session, { projectionMode: 'none' })
          if (cut.header.id !== session || cut.header.origin === 'subagent') return reply(null, 404)
        } catch { return reply(null, 404) }
        return reply(pairs.invite(session))
      }
      case 'right': {
        if (typeof data.connection !== 'string' || (data.right !== 'input' && data.right !== 'view') || typeof data.value !== 'boolean') return reply(null, 400)
        const rights = { ...pairs.status(session), [data.right]: data.value }
        return reply(null, pairs.set(session, data.connection, rights.view, rights.input) ? 200 : 409)
      }
      case 'revoke': return reply(null, typeof data.grant === 'string' && pairs.revoke(session, data.grant) ? 200 : 409)
      case 'take': {
        if (typeof data.connection !== 'string' || typeof data.id !== 'string') return reply(null, 400)
        const text = pairs.consume(session, data.connection, data.id)
        return text === undefined ? reply(null, 409) : reply({ text })
      }
      default: return reply(null, 400)
    }
  } })
}
