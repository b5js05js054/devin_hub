/// <reference types="node" />
/** Actual optional bundle patch and real Loader services; activation must not execute a CLI. */
import { access, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context, FiberState, type Plugin } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Group from '@deepseek-ai/cordis-plugin-group'
import Include, { entryListSchema, type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import { load } from 'js-yaml'
import Agents from '@deepseek-ai/dsh-agent'
import Loop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import Fs from '@deepseek-ai/dsh-fs-local'
import Processes from '@deepseek-ai/dsh-subprocess-local'
import Sandbox from '@deepseek-ai/dsh-sandbox-local'
import Policy from '@deepseek-ai/dsh-sandbox-policy'
import Directory from '@deepseek-ai/dsh-working-directory'
import Forge from '@deepseek-ai/dsh-experimental-forge'
import * as GitHub from '@deepseek-ai/dsh-experimental-forge-github'
import * as GitLab from '@deepseek-ai/dsh-experimental-forge-gitlab'
import Worktrees from '@deepseek-ai/dsh-experimental-worktree'
import * as WorktreeTool from '@deepseek-ai/dsh-experimental-tool-worktree'
import ForgePanel from '@deepseek-ai/dsh-experimental-client-ui-forge'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Typert from '@deepseek-ai/dsh-typert-registry'
import { validateTypertManifest } from '@deepseek-ai/dsh-typert-loader'
import { TYPERT as accessTypes } from '@deepseek-ai/dsh-api-remote-access/typert'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { expect, it, onTestFinished, vi } from 'vitest'

async function productionPatches(): Promise<PatchOptions[]> {
  const url = new URL('../cordis.patch.yml', import.meta.url)
  try { await access(url) } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') return []
    throw error
  }
  const parsed: unknown = load(await readFile(url, 'utf8'), { schema: entryListSchema })
  if (!Array.isArray(parsed)) throw new Error('The Forge bundle patch must be a patch list.')
  return parsed as PatchOptions[]
}

it('leaves a disabled group inert, mounts the explicit patch and withdraws every contribution without a CLI', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-forge-bundle-')))
  const ctx = new Context()
  onTestFinished(async () => {
    try { await ctx.fiber.dispose() } finally { vi.restoreAllMocks(); await rm(root, { recursive: true, force: true }) }
  })
  await ctx.plugin(Loader)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  const modules: Record<string, Plugin> = { agents: Agents, loop: Loop, sessions: Sessions, projections: Projections,
    prompt: Prompt, llm: Llm, tools: Tools, fs: Fs, processes: Processes, sandbox: Sandbox, policy: Policy,
    directory: Directory, typert: Typert, access: RemoteAccess, gateway: Gateway,
    descriptors: { inject: ['typert'], apply: (scope) => { scope.typert.register(validateTypertManifest('@deepseek-ai/dsh-api-remote-access', accessTypes)) } } }
  Object.assign(ctx.loader.builtins, { include: Include, group: Group, ...modules })
  const previous = ctx.loader.internal
  if (previous === undefined) throw new Error('The Loader must provide its source importer.')
  const actual: Record<string, object> = {
    '@deepseek-ai/dsh-experimental-forge': Forge,
    '@deepseek-ai/dsh-experimental-forge-github': GitHub,
    '@deepseek-ai/dsh-experimental-forge-gitlab': GitLab,
    '@deepseek-ai/dsh-experimental-client-ui-forge': ForgePanel,
    '@deepseek-ai/dsh-experimental-worktree': Worktrees,
    '@deepseek-ai/dsh-experimental-tool-worktree': WorktreeTool,
  }
  ctx.loader.internal = {
    ...previous,
    import: async (specifier: string, parentURL: string, attributes: ImportAttributes): Promise<unknown> =>
      actual[specifier] ?? previous.import(specifier, parentURL, attributes),
  }
  const config = join(root, 'cordis.yml')
  const configs: Record<string, object> = { loop: { agents: [] }, policy: { mode: 'danger-full-access', workspaceRoot: root },
    directory: { defaultDirectory: root } }
  await writeFile(config, JSON.stringify(Object.keys(modules).map(name => ({ id: name, name: 'cordis:' + name,
    ...(configs[name] === undefined ? {} : { config: configs[name] }) }))))
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  for (const row of ctx.loader.entries()) expect(row.fiber?.state, row.options.id).toBe(FiberState.ACTIVE)
  const agent = await ctx.agentLoop.create(SessionId('bundle-owner'), {}, { cwd: root })
  const owner = new Peer(ctx, { principal: { kind: 'owner' } })
  const accessStream = await ctx.typertGateway.stream({ peer: owner, namespace: 'remoteAccess', method: 'follow', args: {} })
  const reader = accessStream[Symbol.asyncIterator]()
  try { await expect(reader.next()).resolves.toMatchObject({ done: false, value: { type: 'baseline', owner: true } }) }
  finally { await reader.return?.() }
  expect(ctx.get('forge')).toBeUndefined()
  expect(ctx.get('forgePanel')).toBeUndefined()
  expect(ctx.get('worktrees')).toBeUndefined()
  expect(ctx.tools.get('create_worktree')).toBeUndefined()
  const spawn = vi.spyOn(ctx.subprocess, 'spawn')
  const patches = await productionPatches()
  const emptyFile = join(root, 'optional.cordis.yml')
  await writeFile(emptyFile, '[]\n')
  const disabled = await ctx.loader.create({ name: 'cordis:include',
    config: { path: pathToFileURL(emptyFile).href, patches: [...structuredClone(patches), { id: 'optional-code-review', disabled: true }] } })
  await ctx.loader.await()
  expect(ctx.get('forge')).toBeUndefined()
  expect(ctx.get('forgePanel')).toBeUndefined()
  expect(ctx.get('worktrees')).toBeUndefined()
  expect(ctx.tools.get('create_worktree')).toBeUndefined()
  expect(spawn).not.toHaveBeenCalled()
  const disabledFiber = ctx.loader.resolve(disabled).fiber
  if (disabledFiber === undefined) throw new Error('Expected disabled-layer Include owner.')
  const disabledDispose = disabledFiber.dispose()
  ctx.loader.remove(disabled)
  await disabledDispose

  const enabled = await ctx.loader.create({ name: 'cordis:include',
    config: { path: pathToFileURL(emptyFile).href, patches } })
  await ctx.loader.await()
  expect(ctx.get('forge'), 'The actual Forge bundle patch must activate its registry.').toBeDefined()
  expect(ctx.forge.providers().map(provider => provider.id)).toEqual(['github', 'gitlab'])
  expect(ctx.get('forgePanel')).toBeDefined()
  expect(ctx.get('worktrees')).toBeDefined()
  expect(ctx.tools.get('create_worktree')).toBeDefined()
  const names = Object.keys(actual)
  const rows = [...ctx.loader.entries()].filter(row => names.includes(row.options.name))
  expect(rows).toHaveLength(6)
  for (const row of rows) expect(row.fiber?.state, row.options.name).toBe(FiberState.ACTIVE)
  await expect(ctx.typertGateway.invoke({ peer: owner, namespace: 'forgePanel', method: 'read',
    args: { sessionId: agent.id, url: 'https://unsupported.invalid/o/r/pull/7' } }))
    .rejects.toMatchObject({ code: 'forgePanel/read-failed', details: { code: 'FORGE_UNSUPPORTED' } })
  await expect(ctx.forge.write(agent, { forge: 'github', host: 'github.com', repository: 'o/r', number: 7,
    url: 'https://github.com/o/r/pull/7' }, { kind: 'comment', body: 'Never sent', expectedHead: '1111111111111111111111111111111111111111' },
  new AbortController().signal)).rejects.toMatchObject({ code: 'FORGE_WRITE_DISABLED' })
  expect(spawn).not.toHaveBeenCalled()
  const forge = ctx.forge
  const layerFiber = ctx.loader.resolve(enabled).fiber
  if (layerFiber === undefined) throw new Error('Expected explicit-layer Include owner.')
  const firstPromise = layerFiber.dispose()
  ctx.loader.remove(enabled)
  await firstPromise
  expect(forge.providers()).toEqual([])
  expect(ctx.get('forge')).toBeUndefined()
  expect(ctx.get('forgePanel')).toBeUndefined()
  expect(ctx.get('worktrees')).toBeUndefined()
  expect(ctx.tools.get('create_worktree')).toBeUndefined()
  expect(spawn).not.toHaveBeenCalled()
  await expect(ctx.typertGateway.invoke({ peer: owner, namespace: 'forgePanel', method: 'read',
    args: { sessionId: agent.id, url: 'https://github.com/o/r/pull/7' } })).rejects.toMatchObject({ code: 'gateway/invocation-unavailable' })
}, 60_000)
