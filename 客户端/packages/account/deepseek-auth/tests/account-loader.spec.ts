/** Candidate ordering and destination isolation with the real Platform account and local store. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import Authorization from '@deepseek-ai/dsh-authorization'
import PlatformAccount from '@deepseek-ai/dsh-deepseek-account-platform'
import { credentialKey, credentialRef } from '@deepseek-ai/dsh-credentials'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import DeepSeekAuth from '../src/index.ts'

async function host() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-auth-account-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) }
  })
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  const path = join(directory, 'cordis.yml')
  await writeFile(path, [
    '- name: cordis:credentials', '  config:', `    path: ${JSON.stringify(join(directory, 'credentials.yml'))}`, '    watch: false',
    '- name: cordis:authorization', '- name: cordis:account', '- id: auth', '  name: cordis:auth', '',
  ].join('\n'))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, credentials: LocalCredentials, authorization: Authorization, account: PlatformAccount, auth: DeepSeekAuth })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  await ctx.credentials.modifyRecord(credentialKey('deepseek-account-platform', 'default'), async () => ({ kind: 'grant',
    payload: { version: 1, token: 'fixture-account', issuer: 'https://platform.deepseek.com' } }))
  return ctx
}

it('releases account-only headers and revokes the exact authorization when the account rejects it', async () => {
  const ctx = await host()
  const request = { consumer: 'account-test', accepts: ['account'] as const, destination: { path: '/v1/tools/asr' } }
  const [candidate] = ctx.deepseekAuth.candidates(request)
  expect(candidate).toMatchObject({ kind: 'account', endpoint: 'https://api.deepseek.com/v1/tools/asr' })
  if (candidate === undefined || 'unresolved' in candidate) throw new Error('account candidate missing')
  expect(await candidate.configured()).toBe(true)
  const auth = await candidate.resolve()
  expect(auth).toMatchObject({ headers: { 'x-dsh-auth-token': 'fixture-account' } })
  expect(auth?.revoked?.aborted).toBe(false)
  await auth?.reject?.()
  expect(auth?.revoked?.aborted).toBe(true)
  expect(await candidate.resolve()).toBeUndefined()
  expect(await ctx.credentials.resolve(credentialRef('DEEPSEEK_API_KEY'))).toBeUndefined()
})

it('orders auto billing by the connected model route and withdraws a connection with its owner', async () => {
  const ctx = await host()
  const route = { name: 'test-route', apply(scope: Context) {
    scope.effect(() => ctx.deepseekAuth.connect('account', 'my-account', () => ({ baseURL: 'https://api.deepseek.com/anthropic' })))
  } }
  const fiber = ctx.plugin(route)
  await fiber
  const request = { consumer: 'route-test', accepts: ['api-key', 'account'] as const, route: 'my-account', destination: { path: '/v1/tools/asr' } }
  expect(ctx.deepseekAuth.candidates(request).map(candidate => candidate.kind)).toEqual(['account', 'api-key'])
  await fiber.dispose()
  expect(ctx.deepseekAuth.candidates(request).map(candidate => candidate.kind)).toEqual(['api-key', 'account'])
})

it('does not release a key to embedded credentials, a foreign origin, or a protocol-relative destination', async () => {
  const ctx = await host()
  await ctx.credentials.set(credentialRef('DEEPSEEK_API_KEY'), 'sk-private')
  for (const destination of [{ url: 'https://user@api.deepseek.com/v1/tools/asr' }, { url: 'https://other.invalid/v1/tools/asr' }, { path: '//other.invalid/leak' }]) {
    expect(await ctx.deepseekAuth.authorize({ consumer: 'destination-test', accepts: ['api-key'], destination })).toBeUndefined()
  }
})
