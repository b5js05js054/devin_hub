/** Temporary authorization/resource server. Every test gets independent clients, codes and tokens. */
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { McpServer, createMcpHandler, inputRequired, specTypeSchemas } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { toNodeHandler, type NodeIncomingMessageLike } from '@modelcontextprotocol/node'

/** Create the resource fixture used by Web Settings. */
export function reviewServer() {
  const server = new McpServer({ name: 'local-review', version: '1' })
  server.server.registerCapabilities({ prompts: {} })
  server.server.setRequestHandler('prompts/list', () => ({ prompts: [{ name: 'review', arguments: [{ name: 'topic', required: true }] }] }))
  server.server.setRequestHandler('prompts/get', request => ({ messages: [{ role: 'assistant', content: { type: 'text', text: 'Review ' + request.params.arguments?.topic } }] }))
  return server
}

/** Advertise a resource and request a form answer and roots in a modern input round. */
export function interactionServer() {
  const server = new McpServer({ name: 'interaction', version: '1' }, { capabilities: { prompts: {}, resources: { subscribe: true } } })
  const uri = 'memo://one'
  server.registerResource('memo', uri, {}, async () => ({ contents: [{ uri, text: 'one' }] }))
  server.server.setRequestHandler('prompts/list', () => ({ prompts: [{ name: 'confirm' }] }))
  server.server.setRequestHandler('prompts/get', (_, ctx) => {
    const responses = ctx.mcpReq.inputResponses
    if (!responses) return inputRequired({ inputRequests: {
      confirm: inputRequired.elicit({ message: 'Include summary?', requestedSchema: { type: 'object', properties: { yes: { type: 'boolean' } }, required: ['yes'] } }),
      folders: inputRequired.listRoots(),
    } })
    return { messages: [{ role: 'user', content: { type: 'text', text: JSON.stringify(responses) } }] }
  })
  return server
}

/** Keep the advertised task's status for one legacy HTTP fixture. */
export function taskServer() {
  let cancelled = false
  const task = () => ({ taskId: 'fixture-job', status: cancelled ? 'cancelled' as const : 'working' as const,
    ttl: null, createdAt: '2026-01-01T00:00:00Z', lastUpdatedAt: '2026-01-01T00:00:01Z' })
  return () => {
    const server = new McpServer({ name: 'tasks', version: '1' }, { capabilities: { tasks: { list: {}, cancel: {} } } })
    server.server.setRequestHandler('tasks/list', { params: z.object({}).optional(), result: specTypeSchemas.ListTasksResult }, () => ({ tasks: [task()] }))
    server.server.setRequestHandler('tasks/cancel', { params: z.object({ taskId: z.literal('fixture-job') }), result: specTypeSchemas.CancelTaskResult }, () => {
      cancelled = true
      return task()
    })
    return server
  }
}

/** Start an ephemeral, same-origin issuer with a real SDK resource endpoint. */
export async function localIssuer(makeServer = () => { const server = new McpServer({ name: 'local-test', version: '1' }, { capabilities: { tools: {} } }); server.registerTool('ping', { description: 'Replies pong', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: 'pong' }] })); return server }, anonymous = false, legacy = false) {
  const handler = createMcpHandler(makeServer)
  const handle = toNodeHandler(handler)
  const codes = new Map<string, { challenge: string; redirect: string }>()
  const grants = { exchange: 0, refresh: 0, revoke: 0 }
  let access = '', refresh = '', origin = ''
  let dropPrompt = false
  let refuseRefresh = false
  let tokenScope: string | undefined
  let delayed: { started: () => void; release: Promise<void> } | undefined
  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, origin)
    const json = (status: number, data: object) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) {
      json(200, { resource: origin + '/mcp', authorization_servers: [origin] }); return
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      json(200, { issuer: origin, authorization_endpoint: origin + '/authorize', token_endpoint: origin + '/token',
        revocation_endpoint: origin + '/revoke', response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], authorization_response_iss_parameter_supported: true }); return
    }
    if (url.pathname === '/authorize') {
      if (url.searchParams.get('code_challenge_method') !== 'S256' || url.searchParams.get('client_id') !== 'local-client') { json(400, {}); return }
      const code = randomBytes(18).toString('hex'), redirect = url.searchParams.get('redirect_uri')!
      codes.set(code, { challenge: url.searchParams.get('code_challenge')!, redirect })
      const callback = new URL(redirect)
      callback.searchParams.set('code', code); callback.searchParams.set('state', url.searchParams.get('state')!); callback.searchParams.set('iss', origin)
      res.writeHead(302, { location: callback.href }).end(); return
    }
    if (url.pathname === '/token' || url.pathname === '/revoke') {
      let body = ''; for await (const chunk of req) body += String(chunk)
      const form = new URLSearchParams(body)
      if (form.get('client_id') !== 'local-client') { json(400, { error: 'invalid_client' }); return }
      if (url.pathname === '/revoke') {
        if (delayed) { delayed.started(); await delayed.release }
        const token = form.get('token')
        if (refuseRefresh && form.get('token_type_hint') === 'refresh_token') { json(503, {}); return }
        if (token === refresh) { refresh = ''; grants.revoke++ }
        if (token === access) { access = ''; grants.revoke++ }
        json(200, {}); return
      }
      if (form.get('grant_type') === 'authorization_code') {
        const code = form.get('code')!, signed = codes.get(code); codes.delete(code)
        if (!signed || signed.redirect !== form.get('redirect_uri') || signed.challenge !== createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url')) {
          json(400, { error: 'invalid_grant' }); return
        }
        grants.exchange++
      } else if (form.get('grant_type') === 'refresh_token' && refresh && form.get('refresh_token') === refresh) grants.refresh++
      else { json(400, { error: 'invalid_grant' }); return }
      access = randomBytes(24).toString('hex'); refresh = randomBytes(24).toString('hex')
      json(200, { access_token: access, refresh_token: refresh, token_type: 'Bearer', ...(tokenScope !== undefined && { scope: tokenScope }) }); return
    }
    if (url.pathname === '/mcp') {
      if (dropPrompt && req.headers['mcp-method'] === 'prompts/get') { dropPrompt = false; req.socket.destroy(); return }
      if (!anonymous && (!access || req.headers.authorization !== 'Bearer ' + access)) {
        res.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="' + origin + '/.well-known/oauth-protected-resource"' }).end(); return
      }
      if (legacy && req.method === 'POST' && req.headers['mcp-method'] === 'server/discover') {
        json(404, {}); return
      }
      await handle(req as NodeIncomingMessageLike, res); return
    }
    json(404, {})
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address(); if (!address || typeof address === 'string') throw new Error('Missing fixture address')
  origin = 'http://127.0.0.1:' + String(address.port)
  return {
    endpoint: origin + '/mcp', notify: handler.notify, grants,
    delayRevocation: () => {
      const started = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      delayed = { started: started.resolve, release: release.promise }
      return { started: started.promise, release: release.resolve }
    },
    refuseRefreshRevocation: () => { refuseRefresh = true }, setScope: (scope: string) => { tokenScope = scope },
    dropPrompt: () => { dropPrompt = true }, expire: () => { access = '' }, tokens: () => [access, refresh],
    close: async () => { await handler.close(); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections() }) } }
}
