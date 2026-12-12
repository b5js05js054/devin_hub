/** Real cordis.yml composition for the default retained TypeScript runtime. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import Subprocess from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import SessionStore from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import { expect, it, onTestFinished } from 'vitest'
import NodeRuntime from '../src/index.ts'

it('loads defaults from cordis.yml and retains owner declarations while emitting only requested output', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-ptc-loader-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, fs: FsLocal, subprocess: Subprocess, sandbox: Sandbox, policy: SandboxPolicy, sessions: SessionStore, projections: Projections, runtime: NodeRuntime })
  const rows = [{ name: 'cordis:sessions' }, { name: 'cordis:projections' }, { name: 'cordis:fs' }, { name: 'cordis:subprocess' },
    { name: 'cordis:sandbox' }, { name: 'cordis:policy', config: { mode: 'danger-full-access', workspaceRoot: root } }, { name: 'cordis:runtime' }]
  const config = join(root, 'cordis.yml')
  await writeFile(config, rows.map(row => `- ${JSON.stringify(row)}`).join('\n') + '\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined).map(entry => entry.options.name)).toEqual([])
  const runtime = ctx.ptcRuntime
  const owner = {}
  const run = (program: string) => runtime.run(runtime.resolve({ program, bindings: [], stateOwner: owner }))
  expect(await run('const memo = { count: 4 }; memo')).toMatchObject({ logs: [] })
  expect(await run('memo.count++; console.log("retained"); return memo.count')).toMatchObject({ logs: ['retained'], value: 5 })
  await runtime.release(owner)
}, 30000)
