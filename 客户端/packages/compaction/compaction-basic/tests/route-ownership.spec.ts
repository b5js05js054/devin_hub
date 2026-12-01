import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as CommandCompact from '@deepseek-ai/dsh-command-compact'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { isCompactCheckpointSource } from '@deepseek-ai/dsh-compaction'
import { BasicCompactionEngine, type BasicCompactionConfig } from '@deepseek-ai/dsh-compaction-basic'
import { CONTEXT_WINDOW_EXCEEDED_CODE, createUserMessage, LlmAdapter } from '@deepseek-ai/dsh-llm'
import type { FinishReason, GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { buildForkSeed, SessionId } from '@deepseek-ai/dsh-session'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import { adapter as deepSeekAdapter, server as messagesEndpoint, sse, textEvents } from '../../../llm/llm-deepseek/tests/helpers.ts'

const GATEWAY_ERROR = {
  type: 'server_error', code: 'dsh_compaction_refused',
  message: 'dsh native compaction call refused by billion-context: bili owns compression on this lane',
}
const REFUSAL = '422: ' + JSON.stringify(GATEWAY_ERROR)
const HISTORY = 'Preserve the old decision. ' + 'The original design used red switches. '.repeat(200)

const SUMMARY = 'The design uses red switches.'
const REFUSED = { kind: 'error', failure: { code: 'PI_AI_ERROR', message: REFUSAL } } as const
const OVERFLOW = {
  kind: 'error', failure: { code: CONTEXT_WINDOW_EXCEEDED_CODE, message: 'input exceeds the model context window' },
} as const

/** Only the model response is scripted. All requests come through the production LLM runtime. */
class RouteAdapter extends LlmAdapter {
  summaryFinish: (request: GenerateOptions) => FinishReason = () => REFUSED
  conversationFinish: FinishReason = { kind: 'stop' }
  readonly summaries: GenerateOptions[] = []
  readonly conversations: GenerateOptions[] = []

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return { provider, id: model, name: model, context: { contextWindow: 1024 } }
  }

  override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    const isSummary = request.purpose === 'compaction'
    const calls = isSummary ? this.summaries : this.conversations
    calls.push(request)
    const reason = isSummary ? this.summaryFinish(request) : this.conversationFinish
    if (reason.kind === 'stop') {
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: isSummary ? SUMMARY : 'Acknowledged.' } }
    }
    yield { type: 'finish', reason }
  }
}

async function harness(config: BasicCompactionConfig = {}) {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(TokenMeter)
  const adapter = new RouteAdapter()
  ctx.llm.registerAdapter(['provider', 'second-provider'], adapter)
  await ctx.plugin(BasicCompactionEngine, {
    headroomTokens: 0, thresholdRatio: 0.5, retainTokens: 0,
    maxTokens: 64, compactionRetries: 0, maxOverflowRetries: 1, ...config,
  })
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(CommandCompact)
  const agent = await ctx.agentLoop.create(SessionId('route-owner'), { provider: 'provider', model: 'primary' })
  return { ctx, agent, adapter }
}

async function turn(agent: Agent, text: string) {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

async function compact(ctx: Context, agent: Agent, signal = new AbortController().signal) {
  const execution = await ctx.commands.execute(agent, '/compact', [], signal)
  if (execution === undefined) throw new Error('/compact is missing from the command registry')
  return execution
}

function summaries(agent: Agent) {
  return agent.session.ownEvents().filter(event => event.type === 'compaction/summary')
}

function expectOriginalHistory(agent: Agent) {
  expect(summaries(agent)).toHaveLength(0)
  const visible = agent.session.deriveMessages()
  expect(visible.some(message => isCompactCheckpointSource(message.source))).toBe(false)
  expect(visible.flatMap(message => message.content)).toContainEqual({ type: 'text', text: HISTORY })
}

function expectCheckpoint(agent: Agent, text = SUMMARY) {
  expect(summaries(agent)).toHaveLength(1)
  expect(summaries(agent)[0]?.data.summary).toEqual([{ type: 'text', text }])
  const visible = agent.session.deriveMessages()
  const checkpoints = visible.filter(message => isCompactCheckpointSource(message.source))
  expect(checkpoints).toHaveLength(1)
  expect(checkpoints[0]?.content).toContainEqual({ type: 'text', text })
  expect(visible.flatMap(message => message.content)).not.toContainEqual({ type: 'text', text: HISTORY })
}

function expectOwnedFeedback(result: Awaited<ReturnType<typeof compact>>['result']) {
  expect(result.kind).toBe('error')
  expect(result.text).toMatch(/(?:route|provider|proxy|upstream|lane).*(?:manag|handl|own)|(?:manag|handl|own).*(?:route|provider|proxy|upstream|lane)/i)
  expect(result.text).toMatch(/context|compact|compress/i)
  expect(result.text).not.toMatch(/Compacted \d+ history items/i)
  expect(result).not.toHaveProperty('sourceEventSeq')
}

describe('native compaction route ownership', () => {
  it('submits just one summary request across two pressured turns on a refusing route', async () => {
    const { agent, adapter } = await harness()
    await turn(agent, HISTORY)
    await turn(agent, 'continue after the large input')
    expect(adapter.summaries).toHaveLength(1)
    await turn(agent, 'continue on the same route')

    expect(adapter.summaries).toHaveLength(1)
    expect(adapter.conversations).toHaveLength(3)
    expectOriginalHistory(agent)
    expect(adapter.conversations.at(-1)?.messages.flatMap(message => message.content)).toContainEqual({ type: 'text', text: HISTORY })
  })

  it.each([
    { label: 'forwarded SDK message', body: { error: { type: 'server_error', message: REFUSAL } } },
    { label: 'gateway body', body: GATEWAY_ERROR },
    { label: 'Messages error envelope', body: { type: 'error', error: GATEWAY_ERROR } },
  ])('passes a Messages adapter HTTP refusal ($label) through finish and skips the next wire request', async ({ label, body }) => {
    const wire = await messagesEndpoint(response => {
      response.writeHead(422, { 'content-type': 'application/json' })
      response.end(JSON.stringify(body))
    })
    onTestFinished(() => wire.close())
    const { ctx, agent, adapter } = await harness({ summarizationProvider: 'gateway', summarizationModel: 'primary' })
    ctx.llm.registerAdapter(['gateway'], deepSeekAdapter({ baseURL: wire.url }))
    const finishes: FinishReason[] = []
    ctx.on('llm/stream', async function* (request, next) {
      for await (const chunk of next()) {
        if (request.purpose === 'compaction' && chunk.type === 'finish') finishes.push(chunk.reason)
        yield chunk
      }
    })
    await turn(agent, HISTORY)
    await turn(agent, 'trigger one native summary over HTTP')
    expect(wire.requests[0]?.headers).toMatchObject({
      'x-deepseek-harness-compact': '1', 'x-deepseek-harness-session-id': agent.session.id,
    })
    expect(finishes).toMatchObject([{ kind: 'error', failure: { status: 422 } }])
    if (label === 'forwarded SDK message') expect(finishes[0]).toMatchObject({ failure: { message: REFUSAL } })
    await turn(agent, 'continue after the gateway refused')

    expect(wire.requests, `first adapter finish: ${JSON.stringify(finishes[0])}`).toHaveLength(1)
    expect(adapter.conversations).toHaveLength(3)
    expectOriginalHistory(agent)
  })

  it('retries a Messages HTTP 422 with the same description and a different error code', async () => {
    const wire = await messagesEndpoint((response, count) => {
      if (count === 1) {
        response.writeHead(422, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ type: 'error', error: { ...GATEWAY_ERROR, code: 'invalid_request' } }))
      } else {
        response.end(sse(textEvents))
      }
    })
    onTestFinished(() => wire.close())
    const { ctx, agent } = await harness({ summarizationProvider: 'gateway', summarizationModel: 'primary' })
    ctx.llm.registerAdapter(['gateway'], deepSeekAdapter({ baseURL: wire.url }))
    await turn(agent, HISTORY)
    await turn(agent, 'first summary request is invalid')
    expectOriginalHistory(agent)
    await turn(agent, 'the same summary provider can serve a later request')

    expect(wire.requests).toHaveLength(2)
    expectCheckpoint(agent, 'Hello 世界')
  })

  it.each(['manual', 'pressure'] as const)('commits a usable checkpoint on a normal route through %s', async trigger => {
    const { ctx, agent, adapter } = await harness()
    adapter.summaryFinish = () => ({ kind: 'stop' })
    await turn(agent, HISTORY)
    if (trigger === 'manual') {
      const { result, commandId } = await compact(ctx, agent)
      expect(result).toMatchObject({ kind: 'success', text: expect.stringMatching(/Compacted \d+ history items/) })
      const [summary] = summaries(agent)
      expect(summary?.data.sourceCommandId).toBe(commandId)
      expect(result).toHaveProperty('sourceEventSeq', summary?.seq)
    }
    await turn(agent, 'What was the original decision?')

    expect(adapter.summaries).toHaveLength(1)
    expectCheckpoint(agent)
    const input = adapter.conversations.at(-1)?.messages.flatMap(message => message.content)
    expect(input).toContainEqual({ type: 'text', text: SUMMARY })
    expect(input).not.toContainEqual({ type: 'text', text: HISTORY })
  })

  it.each(['command', 'pressure'] as const)('explains ownership in /compact after a %s refusal', async first => {
    const { ctx, agent, adapter } = await harness()
    await turn(agent, HISTORY)
    if (first === 'command') {
      expectOwnedFeedback((await compact(ctx, agent)).result)
    } else {
      await turn(agent, 'continue after the large input')
    }
    expect(adapter.summaries).toHaveLength(1)
    const { result, commandId } = await compact(ctx, agent)

    expectOwnedFeedback(result)
    expect(agent.session.ownEvents().at(-1)).toMatchObject({ type: 'command/done', data: { commandId, ...result } })
    expectOriginalHistory(agent)
    expect(adapter.summaries).toHaveLength(1)
  })

  it('preserves the original overflow when a known route has no smaller local surface to retry', async () => {
    const { agent, adapter } = await harness()
    await turn(agent, HISTORY)
    await turn(agent, 'establish route ownership under pressure')
    expect(adapter.summaries).toHaveLength(1)
    const generation = agent.session.surface.replaceGeneration
    adapter.conversationFinish = OVERFLOW
    await turn(agent, 'a later conversation request overflows')

    expect(agent.session.ownEvents().at(-1)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'error', error: OVERFLOW.failure } } })
    expect(adapter.conversations).toHaveLength(3)
    expect(agent.session.surface.replaceGeneration).toBe(generation)
    expectOriginalHistory(agent)
    expect(adapter.summaries).toHaveLength(1)
  })

  it.each([
    { provider: 'second-provider', model: 'primary' },
    { provider: 'provider', model: 'second-model' },
  ])('restores summaries when the conversation moves to $provider/$model', async target => {
    const { ctx, agent, adapter } = await harness()
    await turn(agent, HISTORY)
    await turn(agent, 'establish the refusal')
    adapter.summaryFinish = request => request.provider === target.provider && request.model === target.model
      ? { kind: 'stop' } : REFUSED
    ctx.on('agent/request', async (_request, next) => ({ ...await next(), ...target }))
    await turn(agent, 'route the conversation to the other target')
    expect(agent.session.requestHeader()?.config).toMatchObject(target)
    await turn(agent, 'continue under pressure on this target')

    expect(adapter.summaries.map(({ provider, model }) => ({ provider, model }))).toEqual([
      { provider: 'provider', model: 'primary' }, target,
    ])
    expectCheckpoint(agent)
  })

  it('resumes compaction when stream middleware changes only the final summary destination', async () => {
    const { ctx, agent, adapter } = await harness()
    let summaryModel = 'route-managed'
    ctx.on('llm/stream', (request, next) => {
      if (request.purpose === 'compaction') {
        request.provider = 'second-provider'
        request.model = summaryModel
      }
      return next()
    })
    adapter.summaryFinish = request => request.model === 'route-managed' ? REFUSED : { kind: 'stop' }
    await turn(agent, HISTORY)
    await turn(agent, 'first pressure on the managed summary destination')
    await turn(agent, 'second pressure on the same summary destination')
    expect(adapter.summaries.map(request => request.model)).toEqual(['route-managed'])
    summaryModel = 'native'
    await turn(agent, 'continue on the new summary destination')

    expect(agent.session.requestHeader()?.config).toMatchObject({ provider: 'provider', model: 'primary' })
    expect(adapter.summaries.map(request => request.model)).toEqual(['route-managed', 'native'])
    expectCheckpoint(agent)
  })

  it('keeps the refusal when two chat models share the same configured summary route', async () => {
    const { ctx, agent, adapter } = await harness({
      summarizationProvider: 'second-provider', summarizationModel: 'dedicated-summary',
    })
    await turn(agent, HISTORY)
    await turn(agent, 'the dedicated summarizer refuses')
    expect(adapter.summaries.map(request => [request.provider, request.model])).toEqual([
      ['second-provider', 'dedicated-summary'],
    ])
    ctx.on('agent/request', async (_request, next) => ({ ...await next(), model: 'second-chat-model' }))
    await turn(agent, 'switch only the chat model')
    expect(agent.session.requestHeader()?.config.model).toBe('second-chat-model')
    await turn(agent, 'retry pressure through the same dedicated summarizer')

    expect(adapter.summaries).toHaveLength(1)
    expectOriginalHistory(agent)
  })

  it.each(['command', 'pressure'] as const)('allows a forked child on the same route to compact via %s while its parent stays suppressed', async trigger => {
    const { ctx, agent: parent, adapter } = await harness()
    await turn(parent, HISTORY)
    await turn(parent, 'parent receives the refusal')
    expect(adapter.summaries).toHaveLength(1)
    const events = parent.session.snapshotEvents()
    const boundary = events.at(-1)
    if (boundary === undefined) throw new Error('missing parent history')
    const { agent: child } = await ctx.agents.create({
      sessionId: SessionId('child'), parentAgent: parent, agentOptions: parent.options,
      meta: { parentSession: parent.session.id, origin: 'subagent', delegationDepth: 1, isSeeded: true },
      seed: buildForkSeed(events, boundary.seq), inheritedEventCount: parent.session.seq,
    })
    adapter.summaryFinish = () => ({ kind: 'stop' })
    const [, childOutcome] = await Promise.all([
      turn(parent, 'parent continues'),
      trigger === 'command' ? compact(ctx, child) : turn(child, 'child continues independently'),
    ])

    if (trigger === 'command') {
      expect(childOutcome).toMatchObject({ result: { kind: 'success', sourceEventSeq: summaries(child)[0]?.seq } })
    }
    expect(adapter.summaries.map(request => request.sessionId)).toEqual([parent.session.id, child.session.id])
    expectOriginalHistory(parent)
    expectCheckpoint(child)
  })

  it('allows a later summary when the user cancels /compact as the refusal arrives', async () => {
    const { ctx, agent, adapter } = await harness()
    await turn(agent, HISTORY)
    const cancel = new AbortController()
    const reason = new Error('operator cancelled /compact')
    adapter.summaryFinish = () => {
      cancel.abort(reason)
      return REFUSED
    }
    await expect(compact(ctx, agent, cancel.signal)).rejects.toBe(reason)
    await agent.whenIdle()
    expect(adapter.summaries).toHaveLength(1)
    expectOriginalHistory(agent)
    adapter.summaryFinish = () => ({ kind: 'stop' })
    await turn(agent, 'resume after cancellation')

    expect(adapter.summaries).toHaveLength(2)
    expectCheckpoint(agent)
  })

  it.each([
    { label: 'aborted finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'request cancelled' } } },
    { label: 'timeout', reason: { kind: 'error', failure: { code: 'TIMEOUT', message: 'upstream timed out' } } },
    { label: 'a different 422 with the same description', reason: { kind: 'error', failure: {
      code: 'PI_AI_ERROR', message: REFUSAL.replace('"code":"dsh_compaction_refused"', '"code":"invalid_request"'),
    } } },
    { label: 'a similar but distinct error code', reason: { kind: 'error', failure: {
      code: 'PI_AI_ERROR', message: REFUSAL.replace('dsh_compaction_refused', 'dsh_compaction_refused_temporarily'),
    } } },
    { label: 'a truncated provider body', reason: { kind: 'error', failure: {
      code: 'PI_AI_ERROR', message: REFUSAL.slice(0, -1),
    } } },
    { label: 'the exact code quoted only in error prose', reason: { kind: 'error', failure: {
      code: 'PI_AI_ERROR', message: '422: {"code":"invalid_request","message":"dsh_compaction_refused"}',
    } } },
  ] satisfies { label: string; reason: FinishReason }[])('allows a later summary after $label', async ({ reason }) => {
    const { agent, adapter } = await harness()
    adapter.summaryFinish = () => reason
    await turn(agent, HISTORY)
    await turn(agent, 'the first pressure attempt fails')
    expect(adapter.summaries).toHaveLength(1)
    expectOriginalHistory(agent)
    adapter.summaryFinish = () => ({ kind: 'stop' })
    await turn(agent, 'retry after a recoverable failure')

    expect(adapter.summaries).toHaveLength(2)
    expectCheckpoint(agent)
  })
})
