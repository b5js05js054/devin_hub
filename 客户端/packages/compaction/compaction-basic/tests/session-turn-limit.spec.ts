import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry, { installModelSelection, type Agent, type ModelSelectionRef } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import type {} from '@deepseek-ai/dsh-api-session-controller/types'
import * as CommandCompact from '@deepseek-ai/dsh-command-compact'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { ManualCompactionError } from '@deepseek-ai/dsh-compaction'
import BasicCompactionEngine, { type BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import LlmRuntime, { createMessage, createUserMessage, type FinishReason, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import * as LlmPiAi from '@deepseek-ai/dsh-llm-pi-ai'
import SessionStore, { buildForkSeed, Session, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import ToolRuntime, { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import { closeMockServers, mockServer, textEvents, type MockServer } from '../../../llm/llm-pi-ai/tests/mock-server.ts'

const TURN_LIMIT = {
  error: {
    code: 'session_turn_limit_exceeded',
    message: '当前会话模型已回复 100 轮，达到上限。Codex 请输入 /compact 压缩上下文后继续，或输入 /new 新开会话；其他客户端请新建对话。This conversation has reached 100 model turns. Run /compact to continue with a summarized context, or /new to start a new session.',
    type: 'invalid_request_error',
  },
}
const overflow = { status: 400, body: JSON.stringify(TURN_LIMIT) }
const SUMMARY = 'RECOVERY CHECKPOINT: preserve the decision to use red switches.'
const success = (text: string) => ({ events: textEvents.map(event => event.replace('hello', text)) })

function historySeed(route = { provider: 'turn-limit-local', model: 'local-model' }, count = 2): readonly SessionEvent[] {
  const session = Session.create(SessionId('turn-limit-seed'))
  for (let turn = 1; turn <= count; turn += 1) {
    session.append('turn/start', { turn })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: (turn === 1 ? 'OLD HISTORY SENTINEL ' : 'RECENT HISTORY ') + 'old context '.repeat(count > 2 ? 1 : 200) }],
      source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('step/start', { turn, step: 1 })
    session.append('assistant/message', {
      stream: [], turn, step: 1,
      message: createMessage({
        role: 'assistant', content: [{ type: 'text', text: count > 2 ? `reply ${turn}` : 'historical detail '.repeat(200) }],
        source: { kind: 'model', ...route },
      }),
    }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return session.snapshotEvents()
}

/** Test-only YAML composition; only the external HTTP model is scripted. */
async function boot(
  script: Parameters<typeof mockServer>[0],
  compactConfig: BasicCompactionConfig = {},
  seed = historySeed(),
) {
  const server = await mockServer(script)
  onTestFinished(closeMockServers)
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-turn-limit-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  vi.stubEnv('SESSION_TURN_LIMIT_TEST_KEY', 'local-test-key')
  onTestFinished(() => { vi.unstubAllEnvs() })
  const modules = new Map<string, unknown>([
    ['llm', LlmRuntime], ['sessions', SessionStore], ['projection', SessionProjectionRegistry],
    ['prompt', SystemPrompt], ['tools', ToolRuntime], ['agents', AgentRegistry],
    ['loop', AgentLoop], ['meter', TokenMeter], ['compact', BasicCompactionEngine], ['pi-ai', LlmPiAi],
    ['commands', CommandRuntime], ['command-compact', CommandCompact],
  ])
  const rows = ['llm', 'sessions', 'projection', 'prompt', 'tools', 'agents', 'meter', 'commands'].map(name => ({ name }))
  const localProvider = {
    api: 'openai-completions', apiKeyEnv: 'SESSION_TURN_LIMIT_TEST_KEY', baseURL: server.url,
    retryPolicy: { mode: 'normal', maxRetries: 0 },
    models: ['local-model', 'former-local'].map(id => ({ id, contextWindow: 65536, maxTokens: 128 })),
  }
  const config = [
    ...rows,
    { name: 'loop', config: { agents: [] } },
    { name: 'pi-ai', config: { providers: { 'turn-limit-local': localProvider, 'other-local': localProvider } } },
    { name: 'compact', config: {
      thresholdRatio: 1, headroomTokens: 0, retainTokens: 100, maxTokens: 128,
      compactionRetries: 0, maxOverflowRetries: 1, ...compactConfig,
    } },
    { name: 'command-compact' },
  ]
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify(config))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const internal: ModuleLoaderV2 = {
    version: 'v2', loadCache: new Map(),
    import(specifier) {
      if (!modules.has(specifier)) throw new Error('unexpected Loader import: ' + specifier)
      return Promise.resolve(modules.get(specifier))
    },
    register(): never { throw new Error('unexpected module registration') },
    getOrCreateModuleJob(): never { throw new Error('unexpected module job') },
    resolveSync(): never { throw new Error('unexpected synchronous resolution') },
    load(): never { throw new Error('unexpected module load') },
  }
  ctx.loader.internal = internal
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => entry.fiber === undefined && !entry.disabled)).toEqual([])
  expect(ctx.get('compaction')).toBeInstanceOf(BasicCompactionEngine)
  const requests: GenerateOptions[] = []
  const finishes: FinishReason[] = []
  ctx.on('llm/stream', async function* (request, next) {
    requests.push(request)
    for await (const chunk of next()) {
      if (chunk.type === 'finish') finishes.push(chunk.reason)
      yield chunk
    }
  })
  const { agent } = await ctx.agentLoop.createAgent(ctx, {
    sessionId: SessionId('turn-limit-main'), seed,
    agentOptions: { provider: 'turn-limit-local', model: 'local-model' },
  })
  return { ctx, agent, requests, finishes, server, selectModel: modelPicker(agent) }
}

function modelPicker(agent: Agent) {
  const selection: ModelSelectionRef = { current: undefined, assembled: undefined }
  installModelSelection(agent.ctx, selection)
  return (model: string, provider = 'turn-limit-local') => {
    const route = { provider, model }
    agent.session.append('model/selection', route)
    selection.current = route
  }
}

async function turn(agent: Agent, text = 'continue from history') {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

type Route = [purpose: 'compaction' | undefined, model: string]

/** Check both the logical session/purpose and the model actually sent over HTTP. */
function expectRoutes(
  { agent, requests, server }: { agent: Agent; requests: GenerateOptions[]; server: MockServer },
  routes: Route[],
  offset = 0,
) {
  expect(requests.slice(offset).map(({ purpose, model }) => [purpose, model])).toEqual(routes)
  expect(requests.slice(offset).every(({ sessionId, provider }) => sessionId === agent.session.id && provider === 'turn-limit-local')).toBe(true)
  expect(server.requests.slice(offset)).toMatchObject(routes.map(([, model]) => ({ model })))
}

async function useFormerModel(test: Awaited<ReturnType<typeof boot>>) {
  test.selectModel('former-local')
  await turn(test.agent, 'warm up the former model')
  test.selectModel('local-model')
}

async function fork(ctx: Context, parent: Agent) {
  const parentEvents = parent.session.snapshotEvents()
  const { agent: child } = await ctx.agents.create({
    sessionId: SessionId('turn-limit-child'), parentAgent: parent, agentOptions: parent.options,
    meta: { parentSession: parent.session.id, origin: 'subagent', delegationDepth: 1, isSeeded: true },
    seed: buildForkSeed(parentEvents, parentEvents.at(-1)!.seq), inheritedEventCount: parent.session.seq,
  })
  return { agent: child, selectModel: modelPicker(child) }
}

function expectRecovered(agent: Agent, requests: GenerateOptions[]) {
  const conversation = requests.filter(request => request.purpose !== 'compaction')
  const summaries = requests.filter(request => request.purpose === 'compaction')
  expect(conversation).toHaveLength(2)
  expect(summaries).toHaveLength(1)
  expect(requests.map(request => [request.purpose, request.sessionId])).toEqual([
    [undefined, agent.session.id], ['compaction', agent.session.id], [undefined, agent.session.id],
  ])
  expect(JSON.stringify(conversation[0]?.messages)).toContain('OLD HISTORY SENTINEL')
  expect(JSON.stringify(conversation[1]?.messages)).toContain(SUMMARY)
  expect(JSON.stringify(conversation[1]?.messages)).not.toContain('OLD HISTORY SENTINEL')
  const events = agent.session.ownEvents()
  expect(events.filter(event => event.type === 'user/message' && event.data.content.some(
    block => block.type === 'text' && block.text === 'continue from history',
  ))).toHaveLength(1)
  const starts = events.filter(event => event.type === 'step/start' && event.data.turn === 3)
  expect(starts).toHaveLength(1)
  const stepEnd = events.find(event => event.type === 'step/end' && event.data.turn === 3)
  const compact = events.filter(event => event.type.startsWith('compaction/'))
  expect(compact.map(event => event.type)).toEqual(['compaction/start', 'compaction/summary', 'compaction/end'])
  expect(compact.every(event => event.seq > starts[0]!.seq && event.seq < stepEnd!.seq)).toBe(true)
  expect(events.filter(event => event.type === 'turn/end').at(-1)?.data.reason).toMatchInlineSnapshot(
    `
    {
      "kind": "completed",
    }
  `,
  )
  expect(agent.session.deriveMessages().flatMap(message => message.content)).toContainEqual({ type: 'text', text: 'continued' })
}

describe('session turn limit through local HTTP, PiAi, Loader, and the real loop', () => {
  it('compacts an exact HTTP 400 turn limit and rebuilds the same main-agent step', async () => {
    const { agent, requests, server } = await boot([overflow, success(SUMMARY), success('continued')])
    await turn(agent)
    expectRecovered(agent, requests)
    expect(server.paths).toEqual(['/chat/completions', '/chat/completions', '/chat/completions'])
  })

  it.each(['main', 'fork', 'manual'])('summarizes a 100-reply transcript on the same model for %s', async (mode) => {
    const manual = mode === 'manual'
    const main = await boot([...(manual ? [] : [overflow]), overflow, success(SUMMARY), success('continued')], {},
      historySeed(undefined, 101))
    const parentEvents = main.agent.session.snapshotEvents()
    const agent = mode === 'fork' ? (await fork(main.ctx, main.agent)).agent : main.agent
    if (manual) {
      const execution = await main.ctx.commands.execute(agent, '/compact', [], new AbortController().signal)
      expect(execution?.result.kind).toBe('success')
    }
    await turn(agent)
    const summaryRequests = main.requests.filter(request => request.purpose === 'compaction')
    expect(summaryRequests).toHaveLength(2)
    expect(summaryRequests[0]?.messages.filter(message => message.role === 'assistant').length).toBeGreaterThanOrEqual(100)
    expect(main.requests.every(request => request.sessionId === agent.session.id && request.model === 'local-model')).toBe(true)
    const wire = main.server.requests.at(-2)
    const roles = summaryRequests[1]!.messages.map(({ role }) => role)
    expect(roles.filter(role => role !== 'system')).toEqual(['user'])
    expect(wire).toMatchObject({ model: 'local-model', messages: roles.map(role => ({ role })) })
    expect(wire).not.toHaveProperty('tools')
    expect(JSON.stringify(wire)).toContain('OLD HISTORY SENTINEL')
    expect(JSON.stringify(wire)).toContain('reply 100')
    expect(JSON.stringify(main.server.requests.at(-1))).toContain(SUMMARY)
    const summaries = agent.session.ownEvents().filter(event => event.type === 'compaction/summary')
    expect(summaries).toMatchObject([{ data: { model: 'local-model', turnLimitRetry: { model: 'local-model' } } }])
    expect(agent.session.ownEvents().at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    if (mode === 'fork') expect(main.agent.session.snapshotEvents()).toEqual(parentEvents)
  })

  it.each(['main', 'fork'])('recovers automatic compaction on the former model and resumes the original %s conversation', async (scope) => {
    const main = await boot([success('former reply'), overflow, overflow, success(SUMMARY), success('continued')], {},
      historySeed({ provider: 'turn-limit-local', model: 'older-model' }))
    const parentEvents = main.agent.session.snapshotEvents()
    const test = scope === 'main' ? main : { ...main, ...await fork(main.ctx, main.agent) }
    const { agent, requests } = test
    await useFormerModel(test)
    await turn(agent)

    expectRoutes(test, [
      [undefined, 'former-local'], [undefined, 'local-model'], ['compaction', 'local-model'],
      ['compaction', 'former-local'], [undefined, 'local-model'],
    ])
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain(SUMMARY)
    expect(JSON.stringify(requests.at(-1)?.messages)).not.toContain('OLD HISTORY SENTINEL')
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toMatchObject([
      { data: { provider: 'turn-limit-local', model: 'former-local', summary: [{ type: 'text', text: SUMMARY }] } },
    ])
    expect(agent.session.ownEvents().at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
    if (scope === 'fork') expect(main.agent.session.snapshotEvents()).toEqual(parentEvents)
  })

  it('recovers manual compaction on the former model and leaves the conversation on the current model', async () => {
    const test = await boot([success('former reply'), success('current reply'), overflow, success(SUMMARY), success('continued')])
    const { ctx, agent, requests } = test
    await useFormerModel(test)
    await turn(agent, 'use the current model')
    const execution = await ctx.commands.execute(agent, '/compact', [], new AbortController().signal)
    expect(execution?.result.kind).toBe('success')
    await turn(agent)

    expectRoutes(test, [['compaction', 'local-model'], ['compaction', 'former-local'], [undefined, 'local-model']], 2)
    expect(JSON.stringify(requests.at(-1)?.messages)).toContain(SUMMARY)
    const summaries = agent.session.ownEvents().filter(event => event.type === 'compaction/summary')
    expect(summaries).toMatchObject([{ data: {
      sourceCommandId: execution?.commandId, provider: 'turn-limit-local', model: 'former-local', summary: [{ type: 'text', text: SUMMARY }],
    } }])
    expect(execution?.result).toMatchObject({ sourceEventSeq: summaries[0]?.seq })
  })

  it('uses an explicit same-provider selection for manual compaction before the next conversation', async () => {
    const test = await boot([success('last interaction'), success(SUMMARY), success('continued')])
    const { ctx, agent, selectModel } = test
    await turn(agent, 'use the current model')
    selectModel('former-local')
    await expect(ctx.compaction.compactNow(agent, new AbortController().signal)).resolves.not.toBeNull()
    await turn(agent)

    expectRoutes(test, [[undefined, 'local-model'], ['compaction', 'former-local'], [undefined, 'former-local']])
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toMatchObject([
      { data: { provider: 'turn-limit-local', model: 'former-local' } },
    ])
  })

  it('keeps manual summary history on its provider when the pending conversation selection changes providers', async () => {
    const test = await boot([success('last interaction'), success(SUMMARY), success('continue on the selected provider')])
    const { ctx, agent, selectModel, requests, server } = test
    await turn(agent, 'use the current provider')
    selectModel('former-local', 'other-local')
    await expect(ctx.compaction.compactNow(agent, new AbortController().signal)).resolves.not.toBeNull()
    await turn(agent)

    expect(requests.map(({ purpose, provider, model }) => [purpose, provider, model])).toEqual([
      [undefined, 'turn-limit-local', 'local-model'], ['compaction', 'turn-limit-local', 'local-model'],
      [undefined, 'other-local', 'former-local'],
    ])
    expect(server.requests).toMatchObject([{ model: 'local-model' }, { model: 'local-model' }, { model: 'former-local' }])
  })

  it('keeps a configured summary model even when another model replied and is now selected', async () => {
    const test = await boot([success('former reply'), success('current reply'), overflow, overflow], {
      summarizationProvider: 'turn-limit-local', summarizationModel: 'local-model',
    })
    const { agent, ctx, selectModel } = test
    await useFormerModel(test)
    await turn(agent, 'use the current model')
    selectModel('former-local')
    await expect(ctx.compaction.compactNow(agent, new AbortController().signal)).rejects.toBeInstanceOf(ManualCompactionError)

    expectRoutes(test, [['compaction', 'local-model'], ['compaction', 'local-model']], 2)
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
  })

  it('reports the session turn limit and model choice when only an unused catalog model is available', async () => {
    const test = await boot([overflow, overflow, overflow, overflow])
    const { agent, ctx } = test
    const signal = new AbortController().signal
    const attempt = ctx.compaction.compactNow(agent, signal)
    await expect(attempt).rejects.toBeInstanceOf(ManualCompactionError)
    const execution = await ctx.commands.execute(agent, '/compact', [], signal)

    expectRoutes(test, Array<Route>(4).fill(['compaction', 'local-model']))
    expect(execution?.result.kind).toBe('error')
    for (const detail of [/session turn limit/i, /(?:select|choose|switch|another|different|alternative).*model/i]) {
      await expect.soft(attempt).rejects.toThrow(detail)
      expect.soft(execution?.result.text).toMatch(detail)
    }
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
  })

  it('recovers a real forked child without changing its parent history', async () => {
    const { ctx, agent: parent, requests, server } = await boot([overflow, success(SUMMARY), success('continued')])
    const parentEvents = parent.session.snapshotEvents()
    const { agent: child } = await fork(ctx, parent)
    expect(child.session.header).toMatchObject({ parentSession: parent.session.id, origin: 'subagent', isSeeded: true })
    expect(child.session.snapshotEvents().slice(0, parentEvents.length)).toEqual(parentEvents)
    await turn(child)
    expectRecovered(child, requests)
    expect(parent.session.snapshotEvents()).toEqual(parentEvents)
    expect(parent.status).toBe('idle')
    expect(server.paths).toHaveLength(3)
  })

  it('does not reuse a model that only replied in the parent before the fork', async () => {
    const test = await boot([success('reply only in the parent'), overflow, overflow, overflow])
    const { ctx, agent: parent, requests, server, selectModel } = test
    selectModel('former-local')
    await turn(parent)
    const parentEvents = parent.session.snapshotEvents()
    const { agent: child } = await fork(ctx, parent)
    await turn(child)

    expectRoutes({ agent: child, requests, server }, [[undefined, 'local-model'], ['compaction', 'local-model'], ['compaction', 'local-model']], 1)
    expect(child.session.ownEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
    expect(child.session.ownEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'CONTEXT_WINDOW_EXCEEDED' } } },
    })
    expect(parent.session.snapshotEvents()).toEqual(parentEvents)
  })

  it('ignores another provider’s successful reply and this provider’s failed attempt on the same model id', async () => {
    const test = await boot([{ status: 400, body: JSON.stringify({ error: {
      code: 'invalid_request', message: 'former model did not reply', type: 'invalid_request_error',
    } }) }, overflow, overflow, overflow], {}, historySeed({ provider: 'previous-provider', model: 'former-local' }))
    test.selectModel('former-local')
    await turn(test.agent, 'try the former model on this provider')
    test.selectModel('local-model')
    await turn(test.agent)

    expect(test.finishes[0]).toMatchObject({ kind: 'error', failure: { code: 'INVALID_REQUEST' } })
    expectRoutes(test, [[undefined, 'former-local'], [undefined, 'local-model'], ['compaction', 'local-model'], ['compaction', 'local-model']])
    expect(test.agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
  })

  it('stops after both summary models reach the turn limit and preserves the original conversation failure', async () => {
    const test = await boot([success('former reply'), overflow, overflow, overflow])
    const { agent, finishes } = test
    await useFormerModel(test)
    await turn(agent)

    expectRoutes(test, [[undefined, 'local-model'], ['compaction', 'local-model'], ['compaction', 'former-local']], 1)
    const original = finishes[1]
    if (original?.kind !== 'error') throw new Error('missing original HTTP failure')
    expect(original.failure.code).toBe('CONTEXT_WINDOW_EXCEEDED')
    expect(original.failure.message).toContain(TURN_LIMIT.error.message)
    expect(agent.session.ownEvents().at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'error', error: original.failure } } })
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
    expect(JSON.stringify(agent.session.deriveMessages())).toContain('OLD HISTORY SENTINEL')
  })

  it.each([
    { label: 'a token context overflow', status: 400, code: 'context_length_exceeded', message: 'This model maximum context length is 8192 tokens', finish: 'CONTEXT_WINDOW_EXCEEDED' },
    { label: 'route ownership', status: 422, code: 'dsh_compaction_refused', message: 'the provider owns compression', finish: 'dsh_compaction_refused' },
  ])('does not switch to an available former model when the summary reports $label', async ({ status, code, message, finish }) => {
    const test = await boot([success('former reply'), overflow, { status, body: JSON.stringify({
      error: { code, message, type: 'invalid_request_error' },
    }) }])
    await useFormerModel(test)
    await turn(test.agent)

    expectRoutes(test, [[undefined, 'local-model'], ['compaction', 'local-model']], 1)
    expect(test.finishes.at(-1)).toMatchObject({ kind: 'error', failure: { code: finish } })
    expect(test.agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toEqual([])
  })

  it.each([
    { label: 'a permission rejection', reply: { status: 403, body: JSON.stringify(TURN_LIMIT) } },
    { label: 'an ordinary summary failure', reply: { status: 400, body: JSON.stringify({
      error: { code: 'invalid_request', type: 'invalid_request_error', message: 'summary input is invalid' },
    }) } },
  ])('stops after one summary with $label and preserves the original error', async ({ reply }) => {
    const { agent, requests, finishes, server } = await boot([overflow, reply])
    await turn(agent)
    expect(requests.map(request => request.purpose)).toEqual([undefined, 'compaction'])
    expect(requests.every(request => request.sessionId === agent.session.id)).toBe(true)
    expect(server.paths).toHaveLength(2)
    const original = finishes[0]
    expect(original).toMatchObject({ kind: 'error', failure: { code: 'CONTEXT_WINDOW_EXCEEDED' } })
    if (original?.kind !== 'error') throw new Error('missing original HTTP failure')
    expect(original.failure.message).toContain(TURN_LIMIT.error.message)
    expect(finishes).toHaveLength(2)
    expect(agent.session.ownEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'error', error: original.failure } },
    })
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toHaveLength(0)
    expect(JSON.stringify(agent.session.deriveMessages())).toContain('OLD HISTORY SENTINEL')
  })

  it('does not loop when the rebuilt conversation still has the same turn limit', async () => {
    const { agent, requests, server } = await boot([overflow, success(SUMMARY), overflow])
    await turn(agent)
    expect(requests.map(request => request.purpose)).toEqual([undefined, 'compaction', undefined])
    expect(server.paths).toHaveLength(3)
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toHaveLength(1)
    expect(agent.session.ownEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'CONTEXT_WINDOW_EXCEEDED' } } },
    })
  })

  it('does not compact or retry an ordinary HTTP 400', async () => {
    const { agent, requests, server } = await boot([{ status: 400, body: JSON.stringify({
      error: { code: 'invalid_request', type: 'invalid_request_error', message: 'Unknown option: session_turn_limit_exceeded' },
    }) }])
    await turn(agent)
    expect(requests).toHaveLength(1)
    expect(server.paths).toHaveLength(1)
    expect(agent.session.ownEvents().filter(event => event.type.startsWith('compaction/'))).toEqual([])
    expect(agent.session.ownEvents().at(-1)).toMatchObject({
      type: 'turn/end', data: { reason: { kind: 'error', error: { code: 'INVALID_REQUEST' } } },
    })
  })

  it.each<{ stage: string; before: typeof overflow[]; pendingRoutes: Route[] }>([
    { stage: 'conversation', before: [], pendingRoutes: [[undefined, 'local-model']] },
    { stage: 'summary', before: [overflow], pendingRoutes: [[undefined, 'local-model'], ['compaction', 'local-model']] },
    { stage: 'fallback summary', before: [overflow, overflow], pendingRoutes: [
      [undefined, 'local-model'], ['compaction', 'local-model'], ['compaction', 'former-local'],
    ] },
  ])('cancels a pending $stage HTTP response without retrying', async ({ before, pendingRoutes }) => {
    const test = await boot([success('former reply'), ...before, { events: [], holdOpen: true }])
    const { agent, server } = test
    await useFormerModel(test)
    const pending = turn(agent)
    await vi.waitFor(() => { expect(server.paths).toHaveLength(1 + pendingRoutes.length) })
    agent.cancel({ kind: 'user' })
    await pending
    expectRoutes(test, pendingRoutes, 1)
    expect(agent.session.ownEvents().filter(event => event.type === 'compaction/summary')).toHaveLength(0)
    expect(agent.session.ownEvents().at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'aborted' } } })
    expect(JSON.stringify(agent.session.deriveMessages())).toContain('OLD HISTORY SENTINEL')
  })

  it('does not execute an already completed tool side effect again after recovery', async () => {
    const tool = { events: [
      JSON.stringify({ choices: [{ delta: { role: 'assistant', content: '' }, index: 0, finish_reason: null }] }),
      JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'effect-1', type: 'function',
        function: { name: 'record_effect', arguments: '{}' } }] }, index: 0, finish_reason: null }] }),
      JSON.stringify({ choices: [{ delta: {}, index: 0, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 3, completion_tokens: 1 } }),
      '[DONE]',
    ] }
    const { ctx, agent, requests, server } = await boot([tool, overflow, success(SUMMARY), success('continued')])
    let effects = 0
    ctx.tools.register(defineContentToolFixture({
      name: 'record_effect', description: 'Record a single external side effect.', parameters: {},
      async execute() { effects += 1; return [{ type: 'text', text: 'effect recorded' }] },
    }))
    await turn(agent)
    expect(effects).toBe(1)
    expect(server.paths).toHaveLength(4)
    expect(requests.map(request => request.purpose)).toEqual([undefined, undefined, 'compaction', undefined])
    const events = agent.session.ownEvents()
    expect(events.flatMap(event => event.type === 'step/start' && event.data.turn === 3 ? [event.data.step] : [])).toEqual([1, 2])
    expect(events.filter(event => event.type === 'tool/result')).toHaveLength(1)
    expect(events.filter(event => event.type === 'compaction/summary')).toHaveLength(1)
    expect(events.at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
  })
})
