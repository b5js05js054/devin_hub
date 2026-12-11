/** Live Session capability facts through the profile Loader and Remote dispatcher. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import { boot, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineTool } from '@deepseek-ai/dsh-tools'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import AgentPreset from '@deepseek-ai/dsh-agent-preset'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import TypertRegistry from '@deepseek-ai/dsh-typert-registry'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { expect, it, onTestFinished } from 'vitest'
import PluginManager from '../src/index.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    'capability-reader': { readonly kind: 'capability-reader' }
  }
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-capabilities-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); await rm(home, { recursive: true, force: true }) })
  await writeFile(join(home, 'package.json'), '{"name":"capability-profile","dependencies":{}}')
  const profile: ProfileContext = {
    name: 'capabilities', dir: home, home, cwd: home, patchPath: join(home, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), startedBundles: [], overlays: [], telemetryDisabledEnv: undefined,
  }
  const ctx = await boot('capabilities', fileURLToPath(new URL('./fixtures/capabilities.yml', import.meta.url)), [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    Object.assign(ctx.loader.builtins, {
      llm: LlmRuntime, sessions: SessionStore, projections: SessionProjections, systemPrompt: SystemPrompt,
      tools: ToolRuntime, agents: AgentRegistry, agentLoop: AgentLoop, presets: AgentPresets, preset: AgentPreset,
      capabilityManager: PluginManager,
      contribute: { inject: ['tools'], apply(ctx: Context, config: { names: string[]; deferred?: string[] }) {
        for (const name of [...config.names, ...config.deferred ?? []]) ctx.tools.register(defineTool({
          name, description: name, parameters: {}, ...(config.deferred?.includes(name) ? { deferLoading: true } : {}),
          output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
          execute: async () => name,
        }))
      } },
    })
  })
  const first = await ctx.agents.create({ sessionId: SessionId('alpha-session'), setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, 'alpha') } })
  const second = await ctx.agents.create({ sessionId: SessionId('beta-session'), setup: async (agentCtx) => { await ctx.agentPresets.mount(agentCtx, 'beta') } })
  first.agent.ctx.tools.restrict({ deny: ['alpha-hidden'] })
  return { ctx, first, second }
}

it('reads the selected live preset, deferred admission, restrictions and executor denial without cross-session leakage', async () => {
  const { ctx, first, second } = await fixture()
  const signal = new AbortController().signal
  expect(ctx.pluginManager.sessionCapabilities(first.agent.id, signal)).toEqual({
    sessionId: first.agent.id, live: true, preset: { status: 'selected', id: 'alpha' }, mode: 'native',
    visible: ['alpha', 'tool_discovery'], discoverable: ['alpha-later'], restricted: ['alpha-hidden'],
    direct: ['alpha', 'tool_discovery'], nested: [], runtimeDependencies: { ptcRuntime: 'not-required' },
  })
  expect(ctx.pluginManager.sessionCapabilities(second.agent.id, signal)).toMatchObject({
    sessionId: second.agent.id, preset: { status: 'selected', id: 'beta' }, visible: ['beta'], restricted: [],
  })
  const result = await ctx.tools.execute({ name: 'alpha-hidden', arguments: {}, agent: first.agent, signal, callId: ToolCallId('denied') })
  expect(result).toMatchObject({ isError: true, error: { info: { code: 'UNKNOWN_TOOL' } } })
  first.agent.ctx.tools.presentAs('ptc')
  expect(ctx.pluginManager.sessionCapabilities(first.agent.id, signal)).toMatchObject({
    mode: 'ptc', visible: ['alpha', 'tool_discovery'], direct: [], runtimeDependencies: { ptcRuntime: 'missing' },
  })
  expect((await ctx.tools.execute({ name: 'alpha', arguments: {}, agent: first.agent, signal, callId: ToolCallId('direct') })).isError).toBe(true)
})

it('reports a stopped Session as unavailable rather than rebuilding tool names from history', async () => {
  const { ctx, first } = await fixture()
  await first.dispose()
  expect(() => ctx.pluginManager.sessionCapabilities(first.agent.id, new AbortController().signal)).toThrow(expect.objectContaining({
    code: 'plugin-manager/capabilities-unavailable', details: { sessionId: first.agent.id, reason: 'agent-unavailable' },
  }))
})

it('authorizes the explicitly addressed Session through the real Remote dispatcher', async () => {
  const { ctx, first, second } = await fixture()
  await ctx.plugin(TypertRegistry)
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Gateway)
  ctx.typert.resources.register('session', { field: 'sessionId' })
  ctx.remoteAccess.registerPolicy('capability-reader', { bindings: () => [{
    role: { name: 'capabilities', resource: 'session', actions: ['pluginManager/sessionCapabilities'] },
    resource: { kind: 'session', id: first.agent.id },
  }] })
  const peer = new Peer(ctx, { principal: { kind: 'capability-reader' } })
  await expect(ctx.typertGateway.invoke({ peer, namespace: 'pluginManager', method: 'sessionCapabilities', args: { sessionId: first.agent.id } }))
    .resolves.toMatchObject({ sessionId: first.agent.id, visible: ['alpha', 'tool_discovery'] })
  await expect(ctx.typertGateway.invoke({ peer, namespace: 'pluginManager', method: 'sessionCapabilities', args: { sessionId: second.agent.id } }))
    .rejects.toMatchObject({ code: 'remote-access/denied' })
})
