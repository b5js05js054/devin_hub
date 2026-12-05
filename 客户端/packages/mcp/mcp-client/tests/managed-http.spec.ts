/** User-configured local HTTP sessions run through the SDK and Host credential provider. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import { expect, it, onTestFinished } from 'vitest'
import { localIssuer } from './local-issuer.ts'

async function oauthFixture() {
  const fixture = await localIssuer()
  onTestFinished(fixture.close)
  const home = await mkdtemp(join(tmpdir(), 'mcp-managed-'))
  onTestFinished(() => rm(home, { recursive: true, force: true }))
  const ctx = new Context()
  await ctx.plugin(LocalCredentials, { dshHome: home, watch: false })
  onTestFinished(() => ctx.fiber.dispose())
  const { ManagedConnection } = await import('../src/managed.ts')
  const connection = new ManagedConnection(ctx.credentials)
  onTestFinished(() => connection.dispose())
  const options = { endpoint: fixture.endpoint, clientId: 'local-client' }
  const signal = new AbortController().signal
  return { fixture, ctx, connection, options, signal }
}

it('completes a temporary PKCE grant, restores the saved grant, rotates on 401 and revokes both tokens', { timeout: 20_000 }, async () => {
  const { fixture, ctx, connection, options, signal } = await oauthFixture()
  const first = await connection.connect(options, signal)
  expect(first.phase).toBe('authorization')
  const redirect = await fetch(first.authorizationUrl!, { redirect: 'manual' })
  const callback = new URL(redirect.headers.get('location')!)
  const bogus = new URL(callback); bogus.searchParams.set('state', 'wrong')
  expect((await fetch(bogus)).status).toBe(400)
  expect((await fetch(callback)).ok).toBe(true)
  await expect.poll(() => connection.view().phase, { timeout: 10_000 }).toBe('connected')
  expect(await ctx.credentials.listRecords()).toHaveLength(1)
  for (const secret of fixture.tokens()) expect(JSON.stringify(connection.view())).not.toContain(secret)
  await connection.disconnect()
  fixture.expire()
  expect((await connection.connect(options, signal)).phase).toBe('connected')
  expect(fixture.grants).toEqual({ exchange: 1, refresh: 1, revoke: 0 })
  await connection.revoke()
  expect(fixture.grants.revoke).toBe(2)
  expect(await ctx.credentials.listRecords()).toEqual([])
  expect(connection.view().phase).toBe('disconnected')
})

it('closes pending consent on plugin unload and declines a late callback', async () => {
  const { fixture, ctx, connection, options, signal } = await oauthFixture()
  const first = await connection.connect(options, signal)
  const redirect = await fetch(first.authorizationUrl!, { redirect: 'manual' })
  const callback = redirect.headers.get('location')!
  await connection.dispose()
  await expect(fetch(callback)).rejects.toThrow()
  await expect(connection.connect(options, signal)).rejects.toThrow('connection-busy')
  expect(connection.view().authorizationUrl).toBeUndefined()
  expect(await ctx.credentials.listRecords()).toEqual([])
  expect(fixture.grants.exchange).toBe(0)
})

it('attempts access token revocation after an issuer refusal and always clears the local grant', { timeout: 20_000 }, async () => {
  const { fixture, ctx, connection, options, signal } = await oauthFixture()
  const first = await connection.connect(options, signal)
  expect((await fetch(first.authorizationUrl!)).ok).toBe(true)
  await expect.poll(() => connection.view().phase, { timeout: 10_000 }).toBe('connected')
  fixture.refuseRefreshRevocation()
  expect(await connection.revoke()).toBe(false)
  expect(await ctx.credentials.listRecords()).toEqual([])
  expect(fixture.grants.revoke).toBe(1)
})

it('refuses a later refresh that would restore a scope removed by the issuer', { timeout: 30_000 }, async () => {
  const { fixture, connection, options, signal } = await oauthFixture()
  fixture.setScope('read write')
  const consent = await connection.connect(options, signal)
  await fetch(consent.authorizationUrl!)
  await expect.poll(() => connection.view().phase, { timeout: 10_000 }).toBe('connected')
  await connection.disconnect()
  fixture.setScope('read')
  fixture.expire()
  expect((await connection.connect(options, signal)).phase).toBe('connected')
  await connection.disconnect()
  fixture.setScope('read write')
  fixture.expire()
  await expect(connection.connect(options, signal)).rejects.toThrow('connection-failed')
  expect(connection.view().phase).toBe('failed')
})

it('quiesces an unfinished revocation and removes the local credential before unloading', { timeout: 20_000 }, async () => {
  const { fixture, ctx, connection, options, signal } = await oauthFixture()
  const consent = await connection.connect(options, signal)
  await fetch(consent.authorizationUrl!)
  await expect.poll(() => connection.view().phase, { timeout: 10_000 }).toBe('connected')
  const delayed = fixture.delayRevocation()
  const revoke = connection.revoke()
  try {
    await delayed.started
    await connection.dispose()
    expect(await ctx.credentials.listRecords()).toEqual([])
    expect(await revoke).toBe(false)
    await expect(connection.revoke()).rejects.toThrow('connection-busy')
  } finally {
    delayed.release()
    await revoke
  }
})
