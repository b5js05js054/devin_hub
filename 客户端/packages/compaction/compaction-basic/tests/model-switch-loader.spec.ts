/** Target-window model-switch admission through real Loader composition. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader, { type ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LlmRuntime, { LlmAdapter, createAssistantMessage, createUserMessage, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { Session, SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import TokenMeter from '@deepseek-ai/dsh-token-meter'
import BasicCompactionEngine from '../src/index.ts'

class WindowAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  missingContext = false
  refuseSummary = false
  readonly summaryStarted = Promise.withResolvers<void>()
  waitForSummaryCancellation = false

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model,
      ...this.missingContext && model === 'small' ? {} : { context: { contextWindow: model === 'small' ? 2_000 : 100_000 } },
      defaultMaxTokens: 64 })
  }

  override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(request)
    if (request.purpose === 'compaction' && this.waitForSummaryCancellation) {
      this.summaryStarted.resolve()
      const signal = request.signal
      if (signal === undefined) throw new Error('summary cancellation requires the turn signal')
      signal.throwIfAborted()
      await new Promise<never>((_resolve, reject) => {
        signal.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
      })
    }
    if (request.purpose === 'compaction' && this.refuseSummary) {
      yield { type: 'finish', reason: { kind: 'error', failure: { code: 'dsh_compaction_refused', message: 'relay manages compression' } } }
      return
    }
    const text = request.purpose === 'compaction' ? 'CHECKPOINT: keep the red switch requirement.' : 'continued on selected model'
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

function seed(oversizedTail = false) {
  const session = Session.create(SessionId('switch-seed'))
  session.append('request/header', { header: { config: { provider: 'window', model: 'large' } }, reason: 'initial' })
  for (let turn = 1; turn <= 2; turn += 1) {
    session.append('turn/start', { turn })
    session.append('step/start', { turn, step: 1 })
    session.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'Preserve the red switch. ' + 'historical user detail '.repeat(240) }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    session.append('assistant/message', { turn, step: 1, stream: [], message: createAssistantMessage({
      content: [{ type: 'text', text: 'historical assistant detail '.repeat(turn === 2 && !oversizedTail ? 5 : 240) }], source: { provider: 'window', model: 'large' },
    }) }, { surfaceOp: 'append' })
    session.append('step/end', { turn, step: 1 })
    session.append('turn/end', { turn, reason: { kind: 'completed' } })
  }
  return session.snapshotEvents()
}

async function boot(oversizedTail = false, adapter = new WindowAdapter(), history: readonly SessionEvent[] = seed(oversizedTail)) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-model-switch-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const external = { name: 'window-adapter', inject: ['llm'], apply(ctx: Context) {
    ctx.llm.registerAdapter(['window'], adapter)
  } }
  const modules = new Map<string, unknown>([
    ['llm', LlmRuntime], ['sessions', SessionStore], ['projection', SessionProjectionRegistry],
    ['prompt', SystemPrompt], ['tools', ToolRuntime], ['agents', AgentRegistry], ['loop', AgentLoop],
    ['meter', TokenMeter], ['compact', BasicCompactionEngine], ['external', external],
  ])
  const rows = ['llm', 'sessions', 'projection', 'prompt', 'tools', 'agents', 'meter', 'external'].map(name => ({ name }))
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, JSON.stringify([...rows, { name: 'loop', config: { agents: [] } }, { name: 'compact', config: {
    thresholdRatio: 0.8, headroomTokens: 0, retainTokens: 0, maxTokens: 64, compactionRetries: 0,
  } }]))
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
  const { agent } = await ctx.agents.create({ sessionId: SessionId('switch-main'), seed: history,
    agentOptions: { provider: 'window', model: 'large' } })
  return { ctx, agent, adapter }
}

describe('Loader model-switch context admission', () => {
  it.each(['missing-context', 'refused-summary', 'no-safe-range'] as const)('rejects %s before committing the selected route or input', async (failure) => {
    const adapter = new WindowAdapter()
    adapter.missingContext = failure === 'missing-context'
    adapter.refuseSummary = failure === 'refused-summary'
    const single = Session.create(SessionId('indivisible-history'))
    single.append('request/header', { header: { config: { provider: 'window', model: 'large' } }, reason: 'initial' })
    single.append('user/message', createUserMessage({
      content: [{ type: 'text', text: 'indivisible history '.repeat(1_000) }], source: { kind: 'user' },
    }), { surfaceOp: 'append' })
    const { agent } = await boot(false, adapter, failure === 'no-safe-range' ? single.snapshotEvents() : seed())
    const previous = agent.session.requestHeader()
    agent.model!.select({ provider: 'window', model: 'small' })
    const input = createUserMessage({ content: [{ type: 'text', text: 'keep this input' }], source: { kind: 'user' } })
    agent.followup(input)
    await agent.whenIdle()
    expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end'))
      .toMatchObject({ data: { reason: { kind: 'error', error: { code: 'MODEL_SWITCH_COMPACTION_FAILED' } } } })
    expect(agent.session.requestHeader()).toEqual(previous)
    expect(agent.model!.current()).toEqual({ provider: 'window', model: 'small' })
    expect(agent.inbox.nextTurn.map(message => message.id)).toEqual([input.id])
    expect(adapter.requests.map(request => [request.purpose, request.model])).toEqual(
      failure === 'refused-summary' ? [['compaction', 'large']] : [],
    )
  })

  it('preserves cancellation instead of reporting a failed model switch', async () => {
    const adapter = new WindowAdapter()
    adapter.waitForSummaryCancellation = true
    const { agent } = await boot(false, adapter)
    const previous = agent.session.requestHeader()
    agent.model!.select({ provider: 'window', model: 'small' })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'cancel me' }], source: { kind: 'user' } }))
    await adapter.summaryStarted.promise
    agent.cancel({ kind: 'user' })
    await agent.whenIdle()
    expect(agent.session.snapshotEvents().findLast(event => event.type === 'turn/end'))
      .toMatchObject({ data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } })
    expect(agent.session.requestHeader()).toEqual(previous)
    expect(agent.model!.current()).toEqual({ provider: 'window', model: 'small' })
    expect(agent.inbox.nextTurn).toEqual([])
  })

  it('rejects a switch when compaction leaves retained history above the target threshold', async () => {
    const { agent, adapter } = await boot(true)
    agent.model!.select({ provider: 'window', model: 'small' })
    const previous = agent.session.requestHeader()
    const input = createUserMessage({ content: [{ type: 'text', text: 'retry this input' }], source: { kind: 'user' } })
    agent.followup(input)
    await agent.whenIdle()
    const turnEnd = agent.session.snapshotEvents().findLast(event => event.type === 'turn/end')
    expect(turnEnd).toMatchObject({ data: { reason: { kind: 'error', error: { code: 'MODEL_SWITCH_COMPACTION_FAILED' } } } })
    expect(agent.inbox.nextTurn.map(message => message.id)).toEqual([input.id])
    expect(agent.session.requestHeader()).toEqual(previous)
    expect(agent.model!.current()).toEqual({ provider: 'window', model: 'small' })
    expect(agent.session.snapshotEvents().filter(event => event.type === 'user/message').some(event => event.data.id === input.id)).toBe(false)
    expect(adapter.requests.map(request => [request.purpose, request.model])).toEqual([['compaction', 'large']])
  })

  it('compacts retained history for the selected window before changing the request header', async () => {
    const { ctx, agent, adapter } = await boot()
    agent.model!.select({ provider: 'window', model: 'small' })
    const input = createUserMessage({ content: [{ type: 'text', text: 'continue' }], source: { kind: 'user' } })
    agent.followup(input)
    await agent.whenIdle()
    expect(agent.session.snapshotEvents().some(event => event.type === 'compaction/end' && event.data.error === undefined)).toBe(true)
    expect(agent.session.requestHeader()?.config.model).toBe('small')
    expect(ctx.tokenMeter.measure(agent.session, { config: { provider: 'window', model: 'small' } }).totalTokens).toBeLessThan(1_600)
    expect(adapter.requests.map(request => [request.purpose, request.model])).toEqual([['compaction', 'large'], [undefined, 'small']])
    expect(agent.inbox.nextTurn).toEqual([])
    expect(agent.session.deriveMessages().some(message => message.content.some(block => block.type === 'text' && block.text.includes('CHECKPOINT:')))).toBe(true)
  })
})
