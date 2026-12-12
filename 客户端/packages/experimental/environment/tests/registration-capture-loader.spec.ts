/** Captured registration identity cannot silently rebind to a replacement provider. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Projection from '@deepseek-ai/dsh-session-projection'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import { expect, it, onTestFinished } from 'vitest'
import Environment from '../src/index.ts'

it('refuses the replacement of a provider captured before opening', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-captured-provider-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  const first = join(root, 'first')
  const second = join(root, 'second')
  await mkdir(first)
  await mkdir(second)
  await writeFile(join(first, 'value.txt'), 'first-provider')
  await writeFile(join(second, 'value.txt'), 'replacement-provider')
  await ctx.plugin(Loader)
  const modules = { fs: Fs, processes: Processes, sandbox: Sandbox, projections: Projection, policy: Policy, prompt: Prompt,
    environments: Environment }
  Object.assign(ctx.loader.builtins, { include: Include, ...modules })
  const config = join(root, 'cordis.yml')
  await writeFile(config, JSON.stringify(Object.keys(modules).map(name => ({ name: `cordis:${name}`,
    ...(name === 'policy' ? { config: { mode: 'read-only' } } : {}) }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  const registry = ctx.environments
  const signal = new AbortController().signal
  const local = await registry.open(registry.id('local'), signal)
  const id = registry.id('captured')
  const unregister = registry.register({ id, label: 'First', kind: 'local' }, async () => ({ ...local, cwd: first }))
  const current = registry.capture(id, signal)
  expect((await current()).cwd).toBe(first)
  const delayed = registry.capture(id, signal)
  unregister()
  registry.register({ id, label: 'Replacement', kind: 'local' }, async () => ({ ...local, cwd: second }))
  const outcome = await delayed().then(
    world => ({ status: 'resolved', cwd: world.cwd }),
    (error: unknown) => ({ status: 'rejected', code: error instanceof Error && 'code' in error ? error.code : null }),
  )
  expect(outcome).toMatchObject({ status: 'rejected', code: 'ENVIRONMENT_UNAVAILABLE' })
  const replacement = await registry.open(id, signal)
  expect(replacement.cwd).toBe(second)
  expect(await replacement.fs.readText(await replacement.fs.resolve(join(second, 'value.txt')))).toBe('replacement-provider')
})
