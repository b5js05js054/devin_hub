/** Official request authorization through test-only cordis.yml and the real local credential provider. */
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import { createLaunchEnvironmentSnapshot } from '@deepseek-ai/dsh-launch-environment'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'

it('releases each current stored API key through the Loader without capturing a previous operation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-deepseek-auth-'))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(directory, { recursive: true, force: true }) }
  })
  ctx.provide('launchEnvironment', createLaunchEnvironmentSnapshot([]))
  const configPath = join(directory, 'cordis.yml')
  const credentialPath = join(directory, 'credentials.yml')
  const source = await readFile(new URL('./fixtures/cordis.yml', import.meta.url), 'utf8')
  await writeFile(configPath, source.replace('CREDENTIAL_FILE', JSON.stringify(credentialPath)))
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins['credentials-local'] = LocalCredentials
  // Dynamic import keeps an absent implementation a failing feature assertion, not a collection failure.
  const module = await import('../src/index.ts')
  ctx.loader.builtins['deepseek-auth'] = module
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const auth = ctx.get('deepseekAuth')
  expect(auth, 'deepseek-auth must activate from its real service entry').toBeDefined()
  if (auth === undefined) throw new Error('DeepSeek authentication did not activate')
  const request = { consumer: 'loader-test', accepts: ['api-key'] as const, destination: { path: '/v1/tools/asr' } }
  const [candidate] = auth.candidates(request)
  expect(candidate).toMatchObject({ kind: 'api-key', endpoint: 'https://api.deepseek.com/v1/tools/asr' })
  if (candidate === undefined || 'unresolved' in candidate) throw new Error('API-key destination did not resolve')
  expect(await candidate.configured()).toBe(false)
  const reference = credentialRef('DEEPSEEK_API_KEY')
  await ctx.credentials.set(reference, '  sk-first  ')
  expect(await candidate.configured()).toBe(true)
  expect(await candidate.resolve()).toMatchObject({ headers: { authorization: 'Bearer sk-first' } })
  await ctx.credentials.set(reference, 'sk-second')
  expect(await auth.authorize(request)).toMatchObject({ headers: { authorization: 'Bearer sk-second' } })
  await [...ctx.loader.entries()].find(entry => entry.options.id === 'deepseek-auth')?.fiber?.dispose()
  expect(ctx.get('deepseekAuth')).toBeUndefined()
})
