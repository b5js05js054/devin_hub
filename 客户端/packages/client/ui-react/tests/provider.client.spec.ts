// @vitest-environment jsdom
/** Loader participation must enroll the actual shell's React references, not a private bundle copy. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { getStaticModules } from '@deepseek-ai/dsh-client-web/src/seed.ts'
import * as Provider from '../src/client/index.ts'

it('enrolls the shell React identities through a file Loader and removes the service on unload', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const seed = getStaticModules()
  ctx.baseUrl = pathToFileURL(resolve('packages/client/ui-react/tests/fixtures')).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, react: Provider })
  // The page's module table is an external carrier; its exact seed values remain real.
  ctx.provide('modules', { version: 'client', import: async (id: string) => seed[id] } as never)
  const include = await ctx.loader.create({ name: 'cordis:include', config: { path: new URL('cordis.yml', ctx.baseUrl).href } })
  await ctx.loader.await()
  await ctx.loader.resolve(include).fiber?.await()
  const service = ctx.get('uiReact') as Record<string, unknown> | undefined
  expect(service).toBeDefined()
  for (const id of ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', '@tanstack/react-virtual']) {
    expect(service?.[id]).toBe(seed[id])
  }
  const entry = [...ctx.loader.entries()].find(row => row.options.id === 'react')!
  await entry.fiber!.dispose()
  expect(ctx.get('uiReact')).toBeUndefined()
})
