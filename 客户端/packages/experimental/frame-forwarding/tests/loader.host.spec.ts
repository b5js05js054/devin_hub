/** Real Loader composition of channels; only native transport and Desktop texture submission are external fakes. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { afterEach, expect, it } from 'vitest'

const disposers: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})

it('boots frame forwarding outside Desktop without claiming native availability or opening channels', async () => {
  const entryPath = '../src/index.ts'
  const entry = await import(entryPath).catch(() => undefined)
  expect(entry, 'native channels require a real frame-forwarding Loader service').toBeDefined()
  if (entry === undefined) return
  const root = await mkdtemp(join(tmpdir(), 'dsh-frame-loader-'))
  disposers.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context()
  disposers.push(() => ctx.fiber.dispose())
  const config = join(root, 'cordis.yml')
  await writeFile(config, '- name: cordis:frames\n')
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, frames: entry.default })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const frames = ctx.get('frameForwarding')
  expect(await frames?.capabilities()).toEqual({ supported: false, reason: 'desktop-shared-texture-unavailable' })
  await expect(frames?.channel()).rejects.toThrow('unavailable')
})
