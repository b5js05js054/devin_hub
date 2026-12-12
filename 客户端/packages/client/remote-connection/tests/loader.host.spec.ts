/** Remote full-owner login remains independent of the optional session-limited paired-client. */
import { Context, FiberState } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { request as sendHttp } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished, vi } from 'vitest'

async function host(pairing: { requestTtlMs?: number; maxRequests?: number; requestTimeoutMs?: number } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-remote-login-'))
  const ctx = new Context()
  const warnings: string[] = []
  ctx.logger.exporter({ levels: { default: 3 }, export(message) {
    if (message.type === 'warn' || message.type === 'error') warnings.push(message.args.map((value: unknown) => value instanceof Error ? value.stack ?? value.message : String(value)).join(' '))
  } })
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  const config = join(directory, 'cordis.yml')
  const source = await readFile(new URL('./fixtures/cordis.yml', import.meta.url), 'utf8')
  const limits = Object.entries(pairing).map(([key, value]) => `      ${key}: ${String(value)}`).join('\n')
  await writeFile(config, source.replace('CREDENTIAL_FILE', JSON.stringify(join(directory, 'credentials.yml'))) + (limits ? `${limits}\n` : ''))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, 'credentials-local': LocalCredentials, webserver: WebServer, connection: Connection,
    typert: TypertRegistry, 'remote-access': RemoteAccess, gateway: Gateway, 'remote-connection': await import('../src/index.ts') })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  for (const entry of ctx.loader.entries()) {
    await entry.fiber?.await()
    expect(entry.fiber?.state, `${entry.options.name}\n${warnings.join('\n')}`).toBe(FiberState.ACTIVE)
  }
  const send = (path: string, body?: string, cookie?: string, type = 'application/json', headers: Record<string, string> = {}) => new Promise<{ status: number; cookie?: string; body: string }>((resolve, reject) => {
    const req = sendHttp({ hostname: '127.0.0.1', port: ctx.webServer.port, path, method: body === undefined ? 'GET' : 'POST',
      headers: { host: 'remote.invalid', ...(body === undefined ? {} : { 'content-type': type }), ...(cookie === undefined ? {} : { cookie }), ...headers } }, (response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => resolve({ status: response.statusCode ?? 0, cookie: response.headers['set-cookie']?.[0]?.split(';', 1)[0], body: Buffer.concat(chunks).toString() }))
    })
    req.on('error', reject)
    req.end(body)
  })
  const launch = new URL(ctx.connection.authenticatedUrl('http://remote.invalid/'))
  // The real frontend is not needed: authorizeIndex is the same carrier operation used by frontend-static.
  let ownerCookie: string | undefined
  ctx.connection.authorizeIndex({ method: 'GET', url: launch.pathname + launch.search, headers: { host: launch.host } }, {
    writeHead(_status, headers) { ownerCookie = headers?.['set-cookie']?.split(';', 1)[0] }, end() {},
  })
  if (ownerCookie === undefined) throw new Error('owner token did not exchange')
  const rpc = (op: string, values: Record<string, unknown>, cookie?: string) => send(`/api/remoteConnection/${op}`, JSON.stringify({
    type: 'client-request', rpcId: randomUUID(), method: `remoteConnection/${op}`, payload: { args: values },
  }), cookie)
  const owner = async (op: string, values: Record<string, unknown> = {}) => {
    const response = await rpc(op, op === 'status' ? { id: null, ...values } : values, ownerCookie)
    expect(response.status, warnings.join('\n')).toBe(200)
    const envelope = JSON.parse(response.body) as { result: { ok: boolean; value?: unknown; error?: unknown } }
    expect(envelope.result, JSON.stringify(envelope.result.error)).toMatchObject({ ok: true })
    return { ...response, body: JSON.stringify(envelope.result.value) }
  }
  return { ctx, send, owner, ownerCookie, rpc }
}

it('redeems one QR credential once without exposing it in status or accepting a login URL as an access address', async () => {
  const { ctx, send, owner } = await host()
  expect((await send('/api/remoteConnection/status', '{}')).status).toBe(401)
  const created = await owner('create')
  expect(created.status).toBe(200)
  const ticket = JSON.parse(created.body) as { id: string; url: string }
  const qr = new URL(ticket.url)
  expect([qr.origin, qr.search]).toEqual(['http://remote.invalid', '?login=qr'])
  expect(qr.hash).toMatch(/^#[A-Za-z0-9_-]{43}$/u)
  const state = await owner('status', { id: ticket.id })
  expect(JSON.parse(state.body)).toMatchObject({ url: 'http://remote.invalid/', ticket: 'pending' })
  expect(state.body).not.toContain(qr.hash.slice(1))
  const first = await send('/?login=qr', qr.hash.slice(1), undefined, 'text/plain')
  expect(first.status).toBe(204)
  expect(first.cookie).toMatch(/^dsh-remote-/u)
  expect(ctx.connection.admit({ headers: { host: 'remote.invalid', cookie: first.cookie } })).toMatchObject({ purpose: 'browser' })
  expect((await send('/?login=qr', qr.hash.slice(1), undefined, 'text/plain')).status).toBe(410)
  expect((await send('/api/remoteConnection/status', JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'remoteConnection/status', payload: { args: { id: null } } }), first.cookie)).status).toBe(200)
  await [...ctx.loader.entries()].find(entry => entry.options.id === 'remote')?.fiber?.dispose()
  expect((await send('/api/remoteConnection/status', JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'remoteConnection/status', payload: { args: { id: null } } }), first.cookie)).status).toBe(401)
})

it('requires the private applicant credential and first owner approval before issuing a repeatable pairing cookie', async () => {
  const { send, owner } = await host()
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => { clock.mockRestore() })
  const credential = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
  const created = await send('/pairing/request', JSON.stringify(credential))
  expect(created.status).toBe(200)
  const ticket = JSON.parse(created.body) as { code: string }
  expect(ticket.code).toMatch(/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/u)
  const repeated = await send('/pairing/request', JSON.stringify(credential))
  expect(JSON.parse(repeated.body)).toMatchObject({ id: credential.id, code: ticket.code })
  const list = await owner('pairingRequests')
  expect(list.body).not.toContain(credential.secret)
  expect(JSON.parse(list.body).requests).toMatchObject([{ id: credential.id, code: ticket.code }])
  const before = await send('/pairing/status', JSON.stringify(credential))
  expect(before.cookie).toBeUndefined()
  expect(JSON.parse((await owner('decidePairing', { id: credential.id, decision: 'allow' })).body)).toBe('approved')
  expect(JSON.parse((await owner('decidePairing', { id: credential.id, decision: 'deny' })).body)).toBe('approved')
  const wrong = await send('/pairing/status', JSON.stringify({ ...credential, secret: ticket.code }))
  expect(wrong.cookie).toBeUndefined()
  now += 2
  const completed = await send('/pairing/status', JSON.stringify(credential))
  expect(JSON.parse(completed.body)).toEqual({ status: 'completed' })
  expect(completed.cookie).toMatch(/^dsh-remote-/u)
  now += 2
  const redelivered = await send('/pairing/status', JSON.stringify(credential))
  expect(redelivered.cookie).toBe(completed.cookie)
  expect((await send('/api/remoteConnection/status', JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method: 'remoteConnection/status', payload: { args: { id: null } } }), completed.cookie)).status).toBe(200)
})

it('rejects untrusted and malformed anonymous pairing attempts without allocating an approval or issuing a cookie', async () => {
  const { send, owner } = await host()
  const credential = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
  for (const headers of [{ host: 'attacker.invalid' }, { origin: 'http://attacker.invalid' }, { 'sec-fetch-site': 'cross-site' }]) {
    const result = await send('/pairing/request', JSON.stringify(credential), undefined, 'application/json', headers)
    expect(result.status).toBe(403)
    expect(result.cookie).toBeUndefined()
  }
  for (const body of ['{', JSON.stringify({ ...credential, secret: '23456789' }), JSON.stringify({ ...credential, extra: true })]) {
    const result = await send('/pairing/request', body)
    expect(result.status).toBe(400)
    expect(result.cookie).toBeUndefined()
  }
  expect(JSON.parse((await owner('pairingRequests')).body).requests).toEqual([])
  const accepted = await send('/pairing/request', JSON.stringify(credential))
  expect(accepted.status).toBe(200)
  const wrongAuthority = await send('/pairing/status', JSON.stringify(credential), undefined, 'application/json', { host: '127.0.0.1' })
  expect(wrongAuthority.cookie).toBeUndefined()
  expect(JSON.parse(wrongAuthority.body)).toEqual({ status: 'expired' })
})

it('retains the first cancellation and frees bounded pairing capacity only at fixed expiry', async () => {
  const { send, owner } = await host({ requestTtlMs: 100, maxRequests: 1 })
  let now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now)
  onTestFinished(() => { clock.mockRestore() })
  const credential = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
  const other = { id: randomUUID(), secret: randomBytes(32).toString('base64url') }
  expect((await send('/pairing/request', JSON.stringify(credential))).status).toBe(200)
  now += 2
  expect((await send('/pairing/request', JSON.stringify(other))).status).toBe(429)
  const cancelled = await send('/pairing/cancel', JSON.stringify(credential))
  expect(JSON.parse(cancelled.body)).toEqual({ status: 'cancelled' })
  expect(cancelled.cookie).toBeUndefined()
  expect(JSON.parse((await owner('decidePairing', { id: credential.id, decision: 'allow' })).body)).toBe('unavailable')
  now += 2
  expect(JSON.parse((await send('/pairing/status', JSON.stringify(credential))).body)).toEqual({ status: 'cancelled' })
  expect((await send('/pairing/request', JSON.stringify(other))).status).toBe(429)
  now += 100
  expect(JSON.parse((await send('/pairing/status', JSON.stringify(credential))).body)).toEqual({ status: 'expired' })
  expect((await send('/pairing/request', JSON.stringify(other))).status).toBe(200)
})

it('keeps QR source refusals from consuming the invitation and removes a cancelled QR credential', async () => {
  const { send, owner } = await host()
  const created = JSON.parse((await owner('create')).body) as { id: string; url: string }
  const secret = new URL(created.url).hash.slice(1)
  for (const headers of [{ host: 'attacker.invalid' }, { origin: 'http://attacker.invalid' }, { 'sec-fetch-site': 'cross-site' }]) {
    expect((await send('/?login=qr', secret, undefined, 'text/plain', headers)).status).toBe(403)
  }
  expect(JSON.parse((await owner('status', { id: created.id })).body).ticket).toBe('pending')
  const page = await send('/?login=qr')
  expect(page.status).toBe(200)
  expect(page.body).not.toContain(secret)
  expect(JSON.parse((await owner('cancel', { id: created.id })).body)).toBe('cancelled')
  expect((await send('/?login=qr', secret, undefined, 'text/plain')).status).toBe(410)
})

it('rejects malformed owner controls without losing the authenticated owner session', async () => {
  const { send, owner, ownerCookie, rpc } = await host()
  expect((await send('/api/remoteConnection/status', '{', ownerCookie)).status).toBe(400)
  const malformed = await rpc('cancel', { unrelated: true }, ownerCookie)
  expect(malformed.status).toBe(200)
  expect(JSON.parse(malformed.body)).toMatchObject({ result: { ok: false, error: { code: 'gateway/arguments-invalid' } } })
  expect((await owner('status')).status).toBe(200)
})
