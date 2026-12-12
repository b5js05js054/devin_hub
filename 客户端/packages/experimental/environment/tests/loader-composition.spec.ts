/** Real Loader host registration, directory validation and disposal over temporary local files. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LocalSubprocess from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Projection from '@deepseek-ai/dsh-session-projection'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import { afterEach, expect, it } from 'vitest'
import EnvironmentRegistry from '../src/index.ts'

let ctx: Context | undefined
let root: string | undefined
afterEach(async () => {
  await ctx?.fiber.dispose()
  if (root !== undefined) await rm(root, { recursive: true, force: true })
})

it('registers configured local hosts, validates their real directories and removes contributions on unload', async () => {
  root = await mkdtemp(join(tmpdir(), 'dsh-environment-'))
  const checkout = join(root, 'checkout')
  await mkdir(checkout)
  ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = { fs: LocalFileSystem, subprocess: LocalSubprocess, sandbox: Sandbox, projections: Projection,
    policy: Policy, prompt: Prompt, environments: EnvironmentRegistry }
  for (const [name, plugin] of Object.entries(modules)) ctx.loader.builtins[name] = plugin
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify([
    ...Object.keys(modules).filter(name => name !== 'environments').map(name => ({ name: `cordis:${name}`, ...(name === 'policy' ? { config: { mode: 'read-only' } } : {}) })),
    { id: 'environments', name: 'cordis:environments', config: { hosts: [{ id: 'checkout', label: 'Local checkout', kind: 'local', cwd: checkout }] } },
  ]))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const environments = ctx.get('environments') as EnvironmentRegistry | undefined
  expect(environments, 'configured environment plugin must activate').toBeDefined()
  expect(environments!.list()).toMatchObject([{ id: 'local', kind: 'local' }, { id: 'checkout', kind: 'local' }])
  const world = await environments!.open(environments!.id('checkout'), new AbortController().signal)
  expect(await world.directory('.', checkout, new AbortController().signal)).toBe(checkout)
  await expect(world.directory('missing', checkout, new AbortController().signal)).rejects.toMatchObject({ code: 'ENVIRONMENT_DIRECTORY_INVALID' })
  const file = join(checkout, 'world.txt')
  await writeFile(file, 'same execution world')
  expect(await world.fs.readText(await world.fs.resolve(file))).toBe('same execution world')
  const unregister = environments!.register({ id: environments!.id('temporary'), label: 'Temporary', kind: 'local' }, async () => world)
  unregister()
  expect(environments!.list().some(info => info.id === 'temporary')).toBe(false)
  const entry = [...ctx.loader.entries()].find(entry => entry.options.id === 'environments')!
  await entry.fiber!.dispose()
  expect(ctx.get('environments')).toBeUndefined()
})
