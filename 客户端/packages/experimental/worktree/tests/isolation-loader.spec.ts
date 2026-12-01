/** Source-plane Loader composition of opt-in isolation, durable outcome, and unload. */
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import LlmRuntime, { LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import LocalSandbox from '@deepseek-ai/dsh-sandbox-local'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import SessionStore, { pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import WorkingDirectoryService from '@deepseek-ai/dsh-working-directory'
import { afterEach, expect, it } from 'vitest'
import * as Worktree from '../src/index.ts'
import type {} from '../src/isolation-state.ts'
import { git, repository } from './harness.ts'

class LoaderModel extends LlmAdapter {
  readonly entered = Promise.withResolvers<void>()
  readonly release = Promise.withResolvers<void>()

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async * stream(_options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.entered.resolve()
    await this.release.promise
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'loader child result' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'loader child result' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

let ctx: Context | undefined
let root: string | undefined
let model: LoaderModel | undefined

afterEach(async () => {
  model?.release.resolve()
  await ctx?.fiber.dispose()
  ctx = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

it('loads isolated local delegation from cordis.yml and persists retained work without changing the parent', { timeout: 180_000 }, async () => {
  root = await repository()
  const modules = new Map<string, unknown>([
    ['@deepseek-ai/dsh-agent', AgentRegistry],
    ['@deepseek-ai/dsh-session', SessionStore],
    ['@deepseek-ai/dsh-session-projection', SessionProjectionRegistry],
    ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
    ['@deepseek-ai/dsh-llm', LlmRuntime],
    ['@deepseek-ai/dsh-tools', ToolRuntime],
    ['@deepseek-ai/dsh-fs-local', LocalFileSystem],
    ['@deepseek-ai/dsh-subprocess-local', LocalSubprocessRuntime],
    ['@deepseek-ai/dsh-sandbox-local', LocalSandbox],
    ['@deepseek-ai/dsh-sandbox-policy', SandboxPolicyService],
    ['@deepseek-ai/dsh-working-directory', WorkingDirectoryService],
    ['@deepseek-ai/dsh-session-persistence-jsonl', Persistence],
    ['@deepseek-ai/dsh-agent-loop', AgentLoop],
    ['@deepseek-ai/dsh-subagent', SubagentRuntime],
    ['@deepseek-ai/dsh-subagent-spawn-in-process', Spawn],
    ['@deepseek-ai/dsh-experimental-worktree', Worktree],
  ])
  const configurations: Record<string, object> = {
    '@deepseek-ai/dsh-sandbox-policy': { mode: 'danger-full-access' },
    '@deepseek-ai/dsh-session-persistence-jsonl': { root: join(root, '.sessions') },
    '@deepseek-ai/dsh-agent-loop': { agents: [] },
    '@deepseek-ai/dsh-subagent-spawn-in-process': { providerName: 'isolated-loader' },
    '@deepseek-ai/dsh-experimental-worktree': { subagentProviders: ['isolated-loader'], nodeCommand: process.execPath },
  }
  const config = [...modules.keys()].map(name => ({
    name: `cordis:${name}`, ...configurations[name] === undefined ? {} : { config: configurations[name] },
  }))
  const configPath = join(root, 'cordis.yml')
  // JSON is a YAML subset; all real plugin configs enter through Include/Loader.
  await writeFile(configPath, JSON.stringify(config))
  ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  for (const [name, plugin] of modules) ctx.loader.builtins[name] = plugin
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:@deepseek-ai/dsh-experimental-worktree')
  expect(entry?.fiber).toBeDefined()
  await entry!.fiber!.await()
  expect(ctx.get('worktrees')).toBeDefined()
  model = new LoaderModel()
  ctx.llm.registerAdapter(['loader-fixture'], model)
  const parent = await ctx.agentLoop.create(SessionId('loader-parent'), { provider: 'loader-fixture', model: 'fixture' }, { cwd: root })
  let child: Agent | undefined
  ctx.on('subagent/start', info => { child = ctx!.agents.get(info.id) })
  const activation = await ctx.subagents.startActivation({
    provider: 'isolated-loader', label: 'loader isolation',
    request: { parent, prompt: [{ type: 'text', text: 'write isolated deliverable' }] },
    signal: new AbortController().signal, delivery: 'caller',
  })
  await model.entered.promise
  expect(child).toBeDefined()
  const path = ctx.workingDirectory.get(child!.session)
  expect(path).not.toBe(root)
  await writeFile(join(path, 'deliverable.txt'), 'loader work\n')
  model.release.resolve()
  const result = await activation.result
  expect(result.output).toEqual([{ type: 'text', text: 'loader child result' }])
  expect(result.diagnostic).toContain(path)
  expect(result.diagnostic).toContain(await git(path, 'symbolic-ref', '--short', 'HEAD'))
  expect(ctx.workingDirectory.get(parent.session)).toBe(root)
  expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('initial\n')
  await expect(readFile(join(root, 'deliverable.txt'))).rejects.toMatchObject({ code: 'ENOENT' })
  const handle = await ctx.get('sessionPersistence')!.open(activation.childId, 'read')
  try {
    const events = (await handle.read()).events
    expect(events.find(event => event.type === 'subagent/descriptor')?.data).toMatchObject({
      mode: 'continuable', provider: 'isolated-loader',
    })
    const record = events.map(pluginRecordOf).findLast(record => record?.type === 'plugin:worktree/isolation')
    expect(record?.data).toMatchObject({ owner: activation.childId, status: 'retained', path })
    expect(events.find(event => event.seq === record?.seq)?.ignorable).toBe(true)
  } finally {
    await handle.close()
  }
  await entry!.fiber!.dispose()
  expect(ctx.get('worktrees')).toBeUndefined()
  expect(ctx.sessionProjections.stateOf(child!.session, 'worktreeIsolation')).toBeUndefined()
  expect(await readFile(join(path, 'deliverable.txt'), 'utf8')).toBe('loader work\n')
})
