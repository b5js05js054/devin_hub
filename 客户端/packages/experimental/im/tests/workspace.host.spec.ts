/** Hosted IM sessions use the configured directory in the existing workspace registry without changing old Session APIs. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { dump } from 'js-yaml'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import SessionStore from '@deepseek-ai/dsh-session'
import Llm from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Projections from '@deepseek-ai/dsh-session-projection'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import Workspace from '@deepseek-ai/dsh-workspace'
import Presets from '@deepseek-ai/dsh-agent-preset-registry'
import Preset from '@deepseek-ai/dsh-agent-preset'
import { ImAgentHost, sessionIdOf } from '../src/hosting.ts'

it('attaches the created and resumed IM session to its configured workspace and retains the same transcript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-workspace-'))
  const ctx = new Context()
  const host = new ImAgentHost(ctx)
  try {
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['agents', Agents], ['loop', AgentLoop], ['sessions', SessionStore], ['llm', Llm],
      ['prompt', SystemPrompt], ['tools', Tools], ['projections', Projections], ['persistence', Persistence],
      ['storage', Storage], ['domains', Domains], ['json', JsonStorage], ['workspace', Workspace],
      ['presets', Presets], ['preset', Preset],
    ])
    Object.defineProperty(ctx.loader, 'internal', { configurable: true, value: { version: 'v2',
      async import(name: string) { if (!modules.has(name)) throw new Error('Unknown test row ' + name); return modules.get(name) },
    } })
    const file = join(root, 'cordis.yml')
    await writeFile(file, dump([
      { name: 'agents' }, { name: 'loop', config: { agents: [] } }, { name: 'sessions' }, { name: 'llm' },
      { name: 'prompt' }, { name: 'tools' }, { name: 'projections' },
      { name: 'persistence', config: { root: join(root, 'sessions'), compression: 'none' } },
      { name: 'storage' }, { name: 'json', config: { root: join(root, 'domains') } },
      { name: 'domains', config: { backend: 'json' } }, { name: 'workspace' },
      { name: 'presets', config: { default: 'im' } }, { name: 'preset', config: { id: 'im', plugins: [] } },
    ]))
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(file).href } })
    await ctx.loader.await()
    const workspace = await ctx.workspaceRegistry.create(root)
    const id = sessionIdOf('workspace-test', 0)
    const record = {
      key: 'workspace-test', owner: 'dispatcher', sessionId: id, generation: 0,
      composition: { agentPreset: 'im', provider: 'mock', model: 'mock', cwd: root },
      bindings: [], createdAt: 1000, lastActiveAt: 1000,
    }
    const agent = await host.open(record)
    expect(agent.session.header.cwd).toBe(root)
    expect(workspace.sessionIds).toContain(id)
    await host.dispose(id)
    const resumed = await host.open(record)
    expect(resumed.session.id).toBe(id)
    expect(workspace.sessionIds.filter(value => value === id)).toHaveLength(1)
  } finally {
    await host.disposeAll()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
