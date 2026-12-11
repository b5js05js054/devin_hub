/** Smart routing reaches the actual child model request through direct activation. */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { installModelSelection, type Agent, type ModelSelectionRef, type AgentOptions } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ReasoningEffortId, createUserMessage } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import Include from '@deepseek-ai/cordis-plugin-include'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createScope, scopeOf, bindScopeParent } from '@deepseek-ai/dsh-scope'
import { callSubagent } from './harness.ts'
import * as Tool from '../src/index.ts'
import { subagentSmartRoutingPolicy, queueHostSubagentPrompt } from '@deepseek-ai/dsh-subagent/internal'
import SubagentRuntime, { type SubagentTask } from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as Fork from '@deepseek-ai/dsh-subagent-fork-in-process'
import { TestSessionQuery } from '../../subagent/tests/test-session-query.ts'
import { loadStoredSession } from '../../subagent/tests/persistence-helpers.ts'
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

const sessionModel = { provider: 'primary', model: 'session-model' }
const switchedModel = { provider: 'primary', model: 'next-model' }
const complexTask = { kind: 'implementation', complexity: 'complex' } as const
const simpleTask = { kind: 'extraction', complexity: 'simple' } as const

async function setup(enabled = true, reasoning: boolean | number = true, lightScript?: ConstructorParameters<typeof MockAdapter>[0]) {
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
  const selectedEfforts = typeof reasoning === 'number' ? reasoning === 0 ? undefined : efforts.slice(0, reasoning)
    : reasoning ? efforts : undefined
  const info = selectedEfforts === undefined ? undefined : { efforts: selectedEfforts }
  const primary = new MockAdapter(Array.from({ length: 6 }, () => textResponse('primary answer')), info)
  const light = new MockAdapter(lightScript ?? Array.from({ length: 6 }, () => textResponse('light answer')), info)
  ctx.llm.registerAdapter(['primary'], primary)
  ctx.llm.registerAdapter(['light'], light)
  const parent = await ctx.agentLoop.create(SessionId('smart-parent'), sessionModel)
  return { ctx, parent, primary, light, settingsFiber }
}

/** Dispatch through the shared service and retain the concrete activation for restoration tests. */
function delegate(ctx: Context, parent: Agent, task: SubagentTask | undefined = complexTask, agentOptions?: AgentOptions, provider = 'spawn') {
  return ctx.subagents.startActivation({
    provider, label: 'delegated work', delivery: 'caller',
    request: { parent, prompt: [{ type: 'text', text: 'perform the delegated task' }],
      ...task === undefined ? {} : { task }, ...agentOptions === undefined ? {} : { agentOptions } },
    signal: new AbortController().signal,
  })
}

function selectModel(parent: Agent, current = sessionModel): ModelSelectionRef {
  const selection: ModelSelectionRef = { current: { ...current }, assembled: undefined }
  parent.ctx.effect(() => installModelSelection(parent.ctx, selection))
  return selection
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
      expect(subagentSmartRoutingPolicy(ctx.sessionProjections, parent.session)).toEqual({ primaryModel: 'session', lightweightModel })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('inherits the root initial model rather than the obsolete configured primary or child override', async () => {
    const { ctx, parent, primary, light } = await setup()
    const child = await delegate(ctx, parent, complexTask, { ...lightweightModel, reasoningEffort: ReasoningEffortId('brief'), maxTokens: 321 })
    expect((await child.result).stopReason).toBe('completed')
    expect(primary.requests[0]).toMatchObject({ ...sessionModel, reasoningEffort: 'deep', maxTokens: 321 })
    expect(light.requests).toHaveLength(0)
  })

  it('uses the latest root header when no next model is selected and resamples between delegations', async () => {
    const { ctx, parent, primary } = await setup()
    const selection = selectModel(parent, switchedModel)
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'root work' }], source: { kind: 'user' } }))
    await parent.whenIdle()
    expect(parent.session.requestHeader()?.config.model).toBe('next-model')
    selection.current = undefined
    await (await delegate(ctx, parent)).result
    selection.current = { ...sessionModel }
    await (await delegate(ctx, parent)).result
    expect(primary.requests.map(request => request.model)).toEqual(['next-model', 'next-model', 'session-model'])
  })

  it.each(['directory', 'model lookup', 'option listener'] as const)('pins the selected root route before an asynchronous %s', async (stage) => {
    const { ctx, parent, primary } = await setup()
    const selection = selectModel(parent)
    const started = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    let restore = () => {}
    if (stage === 'directory') {
      const ensure = vi.spyOn(ctx.workingDirectory, 'ensure').mockImplementationOnce(async () => {
        started.resolve(undefined)
        await release.promise
        return process.cwd()
      })
      restore = () => { ensure.mockRestore() }
    } else if (stage === 'model lookup') {
      const resolve = ctx.llm.resolveModelInfo.bind(ctx.llm)
      const lookup = vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementationOnce(async (...args) => {
        started.resolve(undefined)
        await release.promise
        return resolve(...args)
      })
      restore = () => { lookup.mockRestore() }
    } else {
      restore = ctx.on('subagent/resolve-options', async (_spec, _provider, next) => {
        started.resolve(undefined)
        await release.promise
        return next()
      })
    }
    const pending = delegate(ctx, parent)
    try {
      await started.promise
      selection.current!.model = 'next-model'
    } finally {
      release.resolve(undefined)
    }
    const child = await pending
    await child.result
    restore()
    expect(primary.requests[0]).toMatchObject(sessionModel)
  })

  it('routes complex work delegated by a lightweight descendant from the owned root selection', async () => {
    const { ctx, parent, primary, light } = await setup(true, true, ['hang'])
    await ctx.agentLoop.create(SessionId('unrelated-root'), lightweightModel)
    const selection = selectModel(parent)
    const lightActivation = await delegate(ctx, parent, simpleTask)
    try {
      const child = ctx.agents.get(lightActivation.childId)!
      selectModel(child, lightweightModel)
      selection.current = { ...switchedModel }
      expect(subagentSmartRoutingPolicy(ctx.sessionProjections, child.session)?.primaryModel).toBe('session')
      await (await delegate(ctx, child)).result
      expect(primary.requests[0]).toMatchObject({ ...switchedModel, reasoningEffort: 'deep' })
      expect(light.requests[0]).toMatchObject(lightweightModel)
    } finally {
      await lightActivation.dispose()
      await lightActivation.result
    }
  })

  it.each(['missing-parent', 'unowned-parent'] as const)('refuses a dynamic root through %s lineage', async (lineage) => {
    const { ctx, parent, primary, light } = await setup()
    const seed = Session.create(SessionId('dynamic-policy-seed'))
    seed.append('subagent/model-selection-policy', {
      allowedModels: [lightweightModel], smartRouting: { primaryModel: 'session', lightweightModel },
    })
    const { agent } = await ctx.agents.create({
      sessionId: SessionId('untrusted-child'), agentOptions: lightweightModel, seed: seed.snapshotEvents(),
      meta: { origin: 'subagent', parentSession: lineage === 'missing-parent' ? SessionId('absent-root') : parent.id },
    })
    await expect(delegate(ctx, agent)).rejects.toThrow('live root and parent chain')
    expect(primary.requests).toHaveLength(0)
    expect(light.requests).toHaveLength(0)
  })

  it('preserves a historical static primary mapping even when the current root model differs', async () => {
    const { ctx, primary } = await setup()
    const seed = Session.create(SessionId('static-policy-seed'))
    seed.append('subagent/model-selection-policy', {
      allowedModels: [primaryModel, lightweightModel], smartRouting: { primaryModel, lightweightModel },
    })
    const { agent } = await ctx.agents.create({
      sessionId: SessionId('static-policy-restored'), seed: seed.snapshotEvents(), agentOptions: sessionModel,
    })
    selectModel(agent, switchedModel)
    await (await delegate(ctx, agent)).result
    expect(primary.requests[0]).toMatchObject(primaryModel)
    expect(subagentSmartRoutingPolicy(ctx.sessionProjections, agent.session)).toEqual({ primaryModel, lightweightModel })
  })

  it('restores an existing child descriptor without resampling the switched root', async () => {
    const { ctx, parent } = await setup()
    await ctx.plugin(TestSessionQuery)
    const selection = selectModel(parent)
    const child = await delegate(ctx, parent)
    await child.result
    await vi.waitFor(() => { expect(ctx.agents.get(child.childId)).toBeUndefined() })
    selection.current = { ...switchedModel }
    await queueHostSubagentPrompt(ctx.subagents, parent, child.childId,
      [{ type: 'text', text: 'continue existing work' }], { kind: 'user' }, new AbortController().signal)
    await vi.waitFor(() => { expect(ctx.agents.get(child.childId)).toBeUndefined() })
    const stored = await loadStoredSession(ctx.sessionPersistence, child.childId)
    expect(stored.events.filter(event => event.type === 'request/header').map(event => event.data.header.config.model))
      .toEqual(['session-model', 'session-model'])
  })

  it('rejects an invalid inherited route instead of falling back to an allowed model', async () => {
    const { ctx, parent, primary, light } = await setup()
    selectModel(parent, { provider: 'missing-provider', model: 'missing-model' })
    await expect(delegate(ctx, parent)).rejects.toThrow('missing-provider')
    expect(ctx.agents.list()).toEqual([parent])
    expect(primary.requests).toHaveLength(0)
    expect(light.requests).toHaveLength(0)
  })

  it('does not publish a child when directory resolution fails', async () => {
    const { ctx, parent, primary, light } = await setup()
    const ensure = vi.spyOn(ctx.workingDirectory, 'ensure').mockRejectedValueOnce(new Error('invalid child directory'))
    await expect(delegate(ctx, parent)).rejects.toThrow('invalid child directory')
    ensure.mockRestore()
    expect(ctx.agents.list()).toEqual([parent])
    expect(primary.requests).toHaveLength(0)
    expect(light.requests).toHaveLength(0)
  })

  it.each([
    [0, 'simple', undefined], [0, 'complex', undefined],
    [1, 'simple', 'brief'], [1, 'standard', 'brief'], [1, 'complex', 'brief'],
    [2, 'simple', 'brief'], [2, 'standard', 'brief'], [2, 'complex', 'balanced'],
  ] as const)('maps %i supported efforts for %s tasks to %s', async (count, complexity, effort) => {
    const { ctx, parent, primary } = await setup(true, count)
    await (await delegate(ctx, parent, { kind: 'implementation', complexity }, { maxTokens: 123 })).result
    expect(primary.requests[0]).toMatchObject({ ...sessionModel, maxTokens: 123 })
    expect(primary.requests[0]?.reasoningEffort).toBe(effort)
  })

  it('keeps fork and external model routes independent of the root next selection', async () => {
    const { ctx, parent, primary, light } = await setup()
    selectModel(parent, switchedModel)
    await ctx.plugin(Fork, { providerName: 'fork' })
    await (await delegate(ctx, parent, simpleTask, undefined, 'fork')).result
    let received: AgentOptions | undefined
    ctx.subagents.registerProvider({
      name: 'external', inheritsParentContext: false,
      capabilities: { agentOptions: true, agentPreset: false, depthLimit: true, outputSchema: false },
      start: async (request) => {
        received = request.agentOptions
        return { id: SessionId('external-smart-test'), dispose: async () => {},
          result: Promise.resolve({ stopReason: 'completed' as const, output: [] }) }
      },
    })
    await (await delegate(ctx, parent, simpleTask, primaryModel, 'external')).result
    expect(primary.requests[0]).toMatchObject(sessionModel)
    expect(primary.requests[0]?.reasoningEffort).toBeUndefined()
    expect(light.requests).toHaveLength(0)
    expect(received).toEqual(primaryModel)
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
    const started = Promise.withResolvers<undefined>()
    const lookup = vi.spyOn(ctx.llm, 'resolveModelInfo').mockImplementationOnce(async (_provider, _model, signal) => {
      expect(signal).toBeDefined()
      started.resolve(undefined)
      return new Promise<never>((_resolve, reject) => {
        signal!.addEventListener('abort', () => { reject(new Error('cancel model lookup')) }, { once: true })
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
