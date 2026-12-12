/** Official model plugins connect their route settings to the shared auth service. */
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Llm from '@deepseek-ai/dsh-llm'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'
import * as Account from '@deepseek-ai/dsh-llm-deepseek-account'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import * as ApiKey from '../src/index.ts'

it('shares official route connections and removes them with their provider fibers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-official-routes-'))
  const ctx = new Context()
  onTestFinished(async () => { try { await ctx.fiber.dispose() } finally { await rm(directory, { recursive: true, force: true }) } })
  const path = join(directory, 'cordis.yml')
  await writeFile(path, [
    '- name: cordis:llm', '- name: cordis:auth',
    '- id: key-route', '  name: cordis:api-key', '  config:', '    baseURL: https://key.invalid/anthropic', '    apiKeyEnv: ROUTE_KEY',
    '- id: account-route', '  name: cordis:account', '  config:', '    baseURL: https://account.invalid/anthropic', '',
  ].join('\n'))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, llm: Llm, auth: DeepSeekAuth, 'api-key': ApiKey, account: Account })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
  await ctx.loader.await()
  expect(ctx.deepseekAuth.routeKind('deepseek-account')).toBe('account')
  expect(ctx.deepseekAuth.routeKind('deepseek-official')).toBe('api-key')
  expect(ctx.deepseekAuth.candidates({ consumer: 'test', route: 'deepseek-official', accepts: ['api-key', 'account'], destination: { path: '/v1/tools/asr' } }))
    .toMatchObject([{ kind: 'api-key', endpoint: 'https://key.invalid/v1/tools/asr', reference: 'ROUTE_KEY' }])
  const account = [...ctx.loader.entries()].find(entry => entry.options.id === 'account-route')
  await account?.fiber?.dispose()
  expect(ctx.deepseekAuth.routeKind('deepseek-account')).toBeUndefined()
  expect(ctx.deepseekAuth.routeKind('deepseek-official')).toBe('api-key')
})
