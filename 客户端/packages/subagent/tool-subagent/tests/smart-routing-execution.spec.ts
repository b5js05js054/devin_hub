/** Smart routing reaches the actual child model request through direct activation. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import Include from '@deepseek-ai/cordis-plugin-include'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createScope, scopeOf, bindScopeParent } from '@deepseek-ai/dsh-scope'
import { callSubagent } from './harness.ts'
import * as Tool from '../src/index.ts'
import { subagentSmartRoutingPolicy } from '@deepseek-ai/dsh-subagent/internal'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountLocalActivations } from '../../subagent/tests/local-activation.ts'
import SubagentModelSelectionConfig from '../src/model-selection-settings.ts'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})
const primaryModel = { provider: 'primary', model: 'main-model' }
const lightweightModel = { provider: 'light', model: 'small-model' }
const efforts = ['brief', 'balanced', 'deep'].map(id => ({ id: ReasoningEffortId(id), name: id }))

async function setup(enabled = true, reasoning = true) {
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await mountLocalActivations(ctx)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(Spawn, { providerName: 'spawn' })
  const settingsFiber = await ctx.plugin(SubagentModelSelectionConfig, {
    enabled: true, allowedModels: [primaryModel, lightweightModel],
    smartRouting: { enabled, primaryModel, lightweightModel },
  })
  const primary = new MockAdapter([textResponse('primary answer')], reasoning ? { efforts } : undefined)
  const light = new MockAdapter([textResponse('light answer')], reasoning ? { efforts } : undefined)
  ctx.llm.registerAdapter(['primary'], primary)
  ctx.llm.registerAdapter(['light'], light)
  const parent = await ctx.agentLoop.create(SessionId('smart-parent'), primaryModel)
  return { ctx, parent, primary, light, settingsFiber }
}

describe('smart subagent dispatch', () => {
  it('routes a classified ordinary tool through a loaded deployment and records the policy', async () => {
    const { ctx, primary, light } = await setup()
    const preset = createScope(ctx, { preset: 'smart-routing-test' })
    await preset.ctx.plugin(Loader)
    const loader = preset.ctx.get('loader')!
    loader.builtins.smartSubagentTool = Tool
    loader.builtins.include = Include
    const directory = await mkdtemp(path.join(os.tmpdir(), 'dsh-smart-subagent-'))
    try {
      const filename = path.join(directory, 'cordis.yml')
      await writeFile(filename, '- id: smart-tool\n  name: cordis:smartSubagentTool\n  config:\n    provider: spawn\n    modelSelectionSettings: true\n')
      await loader.root.update([{ id: 'deployment', name: 'cordis:include', config: { path: pathToFileURL(filename).href } }])
      for (const entry of loader.entries()) await entry.fiber?.await()
      const { agent: parent } = await ctx.agents.create({
        sessionId: SessionId('smart-loaded-parent'), agentOptions: primaryModel,
        setup(agentCtx) { bindScopeParent(scopeOf(agentCtx)!, scopeOf(preset.ctx)!) },
      })
      expect(JSON.stringify(ctx.tools.schemas(parent))).toContain('task_kind')
      const result = await callSubagent(ctx, {
        description: 'extract labels', prompt: 'Extract the labels.',
        task_kind: 'extraction', task_complexity: 'simple',
      }, { agent: parent })
      expect(result.isError, JSON.stringify(result.content)).not.toBe(true)
      await ctx.subagents.waitForChildren(parent)
      expect(light.requests[0]).toMatchObject({ provider: 'light', reasoningEffort: 'brief' })
      expect(primary.requests).toHaveLength(0)
      expect(subagentSmartRoutingPolicy(ctx.sessionProjections, parent.session)).toEqual({ primaryModel, lightweightModel })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('omits effort for models without adjustable reasoning', async () => {
    const { ctx, parent, light } = await setup(true, false)
    const child = await ctx.subagents.startActivation({
      provider: 'spawn', label: 'no reasoning control', delivery: 'caller',
      request: { parent, prompt: [{ type: 'text', text: 'extract text' }], task: { kind: 'extraction', complexity: 'simple' } },
      signal: new AbortController().signal,
    })
    expect((await child.result).stopReason).toBe('completed')
    expect(light.requests[0]?.reasoningEffort).toBeUndefined()
  })

  it('cancels a pending model lookup before publishing a child', async () => {
    const { ctx, parent, primary, light } = await setup()
    const started = Promise.withResolvers<void>()
    const lookup = vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementationOnce(async (_provider, _model, signal) => {
      expect(signal).toBeDefined()
      started.resolve()
      return new Promise<never>((_resolve, reject) => {
        signal!.addEventListener('abort', () => { reject(signal!.reason) }, { once: true })
      })
    })
    const controller = new AbortController()
    const pending = ctx.subagents.startActivation({
      provider: 'spawn', label: 'cancelled lookup', delivery: 'caller',
      request: { parent, prompt: [{ type: 'text', text: 'extract text' }], task: { kind: 'extraction', complexity: 'simple' } },
      signal: controller.signal,
    })
    const rejected = expect(pending).rejects.toThrow('cancel model lookup')
    await started.promise
    controller.abort(new Error('cancel model lookup'))
    await rejected
    expect(ctx.agents.list()).toEqual([parent])
    expect(primary.requests).toHaveLength(0)
    expect(light.requests).toHaveLength(0)
    lookup.mockRestore()
  })

  it('removes the dispatch policy with its settings plugin', async () => {
    const { ctx, parent, primary, light, settingsFiber } = await setup()
    await settingsFiber.dispose()
    const child = await ctx.subagents.startActivation({
      provider: 'spawn', label: 'after disposal', delivery: 'caller',
      request: { parent, prompt: [{ type: 'text', text: 'extract text' }], task: { kind: 'extraction', complexity: 'simple' } },
      signal: new AbortController().signal,
    })
    await child.result
    expect(primary.requests).toHaveLength(1)
    expect(light.requests).toHaveLength(0)
  })

  it.each([
    ['extraction', 'simple', 'light', 'brief'],
    ['selection', 'standard', 'light', 'balanced'],
    ['judgment', 'complex', 'primary', 'deep'],
    ['implementation', 'complex', 'primary', 'deep'],
    ['execution', 'standard', 'primary', 'balanced'],
    ['planning', 'complex', 'primary', 'deep'],
  ] as const)('routes %s / %s to %s with %s reasoning', async (kind, complexity, route, effort) => {
    const { ctx, parent, primary, light } = await setup()
    const child = await ctx.subagents.startActivation({
      provider: 'spawn', label: 'classified work', delivery: 'caller',
      request: { parent, prompt: [{ type: 'text', text: 'perform the delegated task' }], task: { kind, complexity } },
      signal: new AbortController().signal,
    })
    expect((await child.result).stopReason).toBe('completed')
    const selected = route === 'primary' ? primary : light
    expect(selected.requests).toHaveLength(1)
    expect(selected.requests[0]).toMatchObject({ provider: route, reasoningEffort: effort })
    expect((route === 'primary' ? light : primary).requests).toHaveLength(0)
  })

  it('uses the primary model and high effort for an unclassified task', async () => {
    const { ctx, parent, primary, light } = await setup()
    const child = await ctx.subagents.startActivation({
      provider: 'spawn', label: 'unclassified', delivery: 'caller',
      request: { parent, prompt: [{ type: 'text', text: 'do the work' }] },
      signal: new AbortController().signal,
    })
    await child.result
    expect(primary.requests[0]).toMatchObject({ provider: 'primary', reasoningEffort: 'deep' })
    expect(light.requests).toHaveLength(0)
  })

  it('keeps inherited model behavior when smart routing is disabled', async () => {
    const { ctx, parent, primary, light } = await setup(false)
    const child = await ctx.subagents.startActivation({
      provider: 'spawn', label: 'simple extraction', delivery: 'caller',
      request: { parent, prompt: [{ type: 'text', text: 'extract text' }], task: { kind: 'extraction', complexity: 'simple' } },
      signal: new AbortController().signal,
    })
    await child.result
    expect(primary.requests).toHaveLength(1)
    expect(primary.requests[0]?.reasoningEffort).toBeUndefined()
    expect(light.requests).toHaveLength(0)
  })
})
