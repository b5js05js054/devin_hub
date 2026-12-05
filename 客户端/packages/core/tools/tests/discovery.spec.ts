/** Model-visible discovery through the production Agent and tool scheduler. */
import { Context } from '@deepseek-ai/cordis'
import { mountDiscoveryAgents } from './fixtures/discovery-agents.ts'
import { createUserMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { afterEach, describe, expect, it } from 'vitest'
import { MockAdapter, textResponse, toolCallResponse } from '../../agent-loop/tests/mock-adapter.ts'

const contexts: Context[] = []
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

function label(name: string) {
  return defineTool({
    name, description: 'Read a public specimen label.', parameters: {}, deferLoading: true,
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: value }] },
    execute: async () => 'violet',
  })
}

async function host(adapter: MockAdapter, discovery = true) {
  const ctx = new Context()
  contexts.push(ctx)
  const create = await mountDiscoveryAgents(ctx, discovery)
  ctx.llm.registerAdapter(['fixture'], adapter)
  return { ctx, create }
}

const question = () => createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Read the violet specimen label.' }] })

const manage = (id: string, action: string, query: string) => toolCallResponse(id, 'tool_discovery', { action, query })

describe('on-demand tool declarations', () => {
  it('leaves a same-name producer intact in eager mode and reports an opt-in collision', async () => {
    const { ctx, create } = await host(new MockAdapter([]), false)
    const first = await create('eager')
    ctx.tools.register(label('tool_discovery'))
    expect((await ctx.systemPrompt.assemble({ scope: first })).tools.map(tool => tool.name)).toEqual(['tool_discovery'])
    const second = await create('opt-in')
    second.ctx.tools.presentAs('native', true)
    await expect(ctx.systemPrompt.assemble({ scope: second })).rejects.toThrow(/tool_discovery.*already registered/)
  })

  it('keeps dormant registrations visible to host policy so allow and deny masks stay effective', async () => {
    const { ctx, create } = await host(new MockAdapter([]))
    const agent = await create('catalog-policy')
    const owned = label('read_owned')
    ctx.tools.register(owned)
    const matching = ctx.tools.schemas(agent).filter(tool => tool.name === 'read_owned')
    expect(matching.map(tool => tool.name)).toEqual(['read_owned'])
    expect(ctx.tools.get('read_owned', agent)).toBe(owned)
    agent.ctx.tools.restrict({ deny: matching.map(tool => tool.name) })
    ctx.tools.register(label('read_other'))
    const selection = await ctx.tools.execute({ name: 'tool_discovery', agent, callId: ToolCallId('select'),
      arguments: { action: 'activate', query: 'read_owned' }, signal: new AbortController().signal })
    expect(selection.isError).toBe(true)
    expect(ctx.tools.get('read_owned', agent)).toBeUndefined()
    expect((await ctx.systemPrompt.assemble({ scope: agent })).tools.map(tool => tool.name)).toEqual(['tool_discovery'])
  })

  it('checks the current scope, registration and execution policy for every call', async () => {
    let ran = 0
    const adapter = new MockAdapter([])
    const { ctx, create } = await host(adapter)
    const first = await create('first')
    const second = await create('second')
    const read = label('read_label')
    const register = () => ctx.tools.register({ ...read, execute: async () => { ran++; return 'violet' } })
    const remove = register()
    ctx.tools.register(label('read_excluded'))
    const call = (agent: typeof first, name: string, args = {}) => ctx.tools.execute({
      name, agent, callId: ToolCallId('probe'), arguments: args, signal: new AbortController().signal,
    })
    const select = { action: 'activate', query: 'read_label' }
    expect((await call(first, 'read_label')).isError).toBe(true)
    first.ctx.tools.restrict({ deny: ['read_excluded'] })
    expect((await call(first, 'tool_discovery', { action: 'search', query: 'excluded' })).value).toEqual({ matches: [], more: false })
    expect((await call(first, 'tool_discovery', { action: 'activate', query: 'read_excluded' })).isError).toBe(true)
    expect((await call(first, 'tool_discovery', select)).isError).toBe(false)
    expect((await call(second, 'read_label')).isError).toBe(true)
    const guard = first.ctx.tools.guard(exec => exec.name === 'read_label' ? 'specimen sealed' : undefined)
    const denied = await call(first, 'read_label')
    expect(denied.isError && denied.error.message).toContain('specimen sealed')
    expect(ran).toBe(0)
    guard()
    expect((await call(first, 'read_label')).value).toBe('violet')
    remove()
    expect((await call(first, 'read_label')).isError).toBe(true)
    register()
    expect((await call(first, 'read_label')).isError).toBe(true)
    expect(ran).toBe(1)
    second.ctx.tools.restrict({ allow: ['read_label'] })
    expect((await call(second, 'tool_discovery', select)).isError).toBe(true)
    expect((await call(second, 'read_label')).isError).toBe(true)
  })

  it('resolves selections against the current registration when a local tool shadows an active ancestor', async () => {
    const { ctx, create } = await host(new MockAdapter([]))
    const first = await create('shadowed')
    const original = label('read_label')
    let remove = ctx.tools.register(original)
    const call = (name: string, args = {}) => ctx.tools.execute({ agent: first, name, arguments: args, callId: ToolCallId('shadow'), signal: new AbortController().signal })
    const select = () => call('tool_discovery', { action: 'activate', query: 'read_label' })
    expect((await select()).isError).toBe(false)
    const local = first.ctx.tools.register({ ...original, execute: async () => 'local' })
    expect((await call('read_label')).isError).toBe(true)
    expect((await select()).isError).toBe(false)
    expect((await call('read_label')).value).toBe('local')
    local()
    expect((await call('read_label')).value).toBe('violet')
    remove()
    remove = ctx.tools.register(original)
    expect((await call('read_label')).isError).toBe(true)
    remove()
  })

  it('returns bounded search matches, rejects invalid selections and keeps guesses inactive', async () => {
    const { ctx, create } = await host(new MockAdapter([]))
    const agent = await create('bounded')
    const names = Array.from({ length: 11 }, (_, i) => 'read_label_' + String(i))
    for (const name of names) ctx.tools.register(label(name))
    const call = (action: string, query: string) => ctx.tools.execute({ agent, name: 'tool_discovery', arguments: { action, query }, callId: ToolCallId('probe'), signal: new AbortController().signal })
    expect((await call('search', 'SPECIMEN')).value).toEqual({ matches: names.slice(0, 10).map(name => ({ name, active: false })), more: true })
    expect((await call('search', 'read_label_10')).value).toEqual({ matches: [{ name: 'read_label_10', active: false }], more: false })
    for (const [action, query] of [['other', names[0]!], ['activate', ' '], ['activate', 'missing'], ['revoke', 'missing']] as const) {
      expect((await call(action, query)).isError).toBe(true)
    }
    expect((await ctx.systemPrompt.assemble({ scope: agent })).tools.map(tool => tool.name)).toEqual(['tool_discovery'])
  })

  it('replays a previously active read without invoking it and starts the next live Agent cold', async () => {
    let reads = 0
    const adapter = new MockAdapter([manage('select', 'activate', 'read_label'), toolCallResponse('read', 'read_label', {}), textResponse('done'),
      toolCallResponse('stale-read', 'read_label', {}), textResponse('done')])
    const { ctx } = await host(adapter)
    const entry = label('read_label')
    ctx.tools.register({ ...entry, execute: async () => { reads++; return 'violet' } })
    const sessionId = SessionId('reattached-label')
    const agentOptions = { provider: 'fixture', model: 'label-reader' }
    const first = await ctx.agents.create({ sessionId, agentOptions })
    first.agent.followup(question())
    await first.agent.whenIdle()
    const seed = structuredClone(first.agent.session.snapshotEvents())
    await first.dispose()
    const next = await ctx.agents.create({ sessionId, agentOptions, seed })
    expect(next.agent.session.deriveMessages().filter(message => message.role === 'tool').map(message => message.content)).toContainEqual([{ type: 'text', text: 'violet' }])
    expect(reads).toBe(1)
    next.agent.followup(question())
    await next.agent.whenIdle()
    expect(adapter.requests.at(-1)?.tools?.map(tool => tool.name)).toEqual(['tool_discovery'])
    expect(next.agent.session.snapshotEvents().filter(event => event.type === 'tool/result').at(-1)?.data.message.isError).toBe(true)
    expect(reads).toBe(1)
  })

  it('keeps a blocked or stale activation out of the next model request', async () => {
    const adapter = new MockAdapter([manage('blocked', 'activate', 'read_label'), manage('stale', 'activate', 'read_label'),
      toolCallResponse('unavailable', 'read_label', {}), textResponse('done')])
    const { ctx, create } = await host(adapter)
    const tool = label('read_label')
    const dispose = ctx.tools.register(tool)
    const agent = await create('blocked')
    agent.ctx.on('tools/post-execute', (exec, _result, next) => {
      if (exec.callId === ToolCallId('blocked')) return Promise.resolve({ kind: 'block', feedback: [{ type: 'text', text: 'not selected' }] })
      if (exec.callId === ToolCallId('stale')) { dispose(); ctx.tools.register(tool) }
      return next()
    })
    agent.followup(question())
    await agent.whenIdle()
    const results = agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    expect(results.map(event => event.data.message.isError)).toEqual([true, true, true])
    expect(adapter.requests.every(request => request.tools?.every(tool => tool.name === 'tool_discovery'))).toBe(true)
  })

  it.each(['in-history', 'addition-only', undefined] as const)('reconstructs declarations and tool outcomes on route %s', async (update) => {
    const adapter = new MockAdapter([manage('select', 'activate', 'read_label'), toolCallResponse('read', 'read_label', {}),
      manage('drop', 'revoke', 'read_label'), toolCallResponse('removed', 'read_label', {}), textResponse('done')])
    if (update) adapter.toolUpdate = update
    const { ctx, create } = await host(adapter)
    ctx.tools.register(label('read_label'))
    const agent = await create('replay')
    agent.followup(question())
    await agent.whenIdle()
    const events = agent.session.snapshotEvents()
    const restored = Session.create(agent.id, structuredClone(events))
    expect(restored.deriveMessages()).toEqual(agent.session.deriveMessages())
    expect(restored.requestHeader()?.tools?.map(tool => tool.name)).toEqual(['tool_discovery'])
    expect(restored.toolHistory()).toEqual(adapter.requests.at(-1)?.toolHistory)
    const headers = events.filter(event => event.type === 'request/header')
    const declarations = headers.map((header) => {
      const prefix = Session.create(agent.id, events.slice(0, events.indexOf(header) + 1))
      return prefix.requestHeader()?.tools?.map(tool => tool.name)
    })
    expect(declarations).toEqual([
      ['tool_discovery'], ['read_label', 'tool_discovery'], ['tool_discovery'],
    ])
    expect(events.filter(event => event.type === 'developer/message').map(event => event.data.message.content)).toEqual([
      [{ type: 'tool-addition', toolName: 'read_label' }], [{ type: 'tool-removal', toolName: 'read_label' }],
    ])
    const last = adapter.requests.at(-1)
    if (update === 'in-history') {
      expect(last?.tools?.find(tool => tool.name === 'read_label')).toHaveProperty('deferLoading', true)
      expect(last?.messages.filter(message => message.role === 'developer').at(-1)?.content).toEqual([{ type: 'tool-removal', toolName: 'read_label' }])
    } else {
      expect(last?.tools?.map(tool => tool.name)).toEqual(['tool_discovery'])
    }
    expect(events.filter(event => event.type === 'tool/result').at(-1)?.data.message.isError).toBe(true)
  })

  it('offers a matching registered tool only after activation and stops offering it after revocation', async () => {
    const adapter = new MockAdapter([
      manage('find', 'search', 'specimen'), manage('select', 'activate', 'read_label'),
      toolCallResponse('read', 'read_label', {}), manage('drop', 'revoke', 'read_label'), textResponse('done'),
    ])
    const { ctx, create } = await host(adapter)
    ctx.tools.register(label('read_label'))
    const agent = await create('violet')
    agent.followup(question())
    await agent.whenIdle()
    expect(adapter.requests.map(request => request.tools?.map(tool => tool.name))).toEqual([
      ['tool_discovery'], ['tool_discovery'], ['read_label', 'tool_discovery'],
      ['read_label', 'tool_discovery'], ['tool_discovery'],
    ])
    const results = agent.session.snapshotEvents().filter(event => event.type === 'tool/result')
    expect(results.map(event => event.data.message.isError)).not.toContain(true)
    expect(results[0]?.data.message.content).toEqual([{ type: 'text', text: JSON.stringify({ matches: [{ name: 'read_label', active: false }], more: false }) }])
    expect(results.find(event => event.data.message.toolCallId === ToolCallId('read'))?.data.message.content).toEqual([{ type: 'text', text: 'violet' }])
  })
})
