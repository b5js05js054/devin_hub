import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentPresets from '@deepseek-ai/dsh-agent-preset-registry'
import SubagentModelSelectionConfig from '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
import * as ToolSubagent from '@deepseek-ai/dsh-tool-subagent'
import type { SubagentModelSelectionSettings } from '@deepseek-ai/dsh-tool-subagent/model-selection-settings'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { ReasoningEffortId, ToolCallId, createUserMessage } from '@deepseek-ai/dsh-llm'
import { scopeOf } from '@deepseek-ai/dsh-scope'
import { Session, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQueryEngine from '@deepseek-ai/dsh-session-query'
import SubagentService from '@deepseek-ai/dsh-subagent'
import * as SubagentFork from '@deepseek-ai/dsh-subagent-fork-in-process'
import * as SubagentSpawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { renderPrompt, renderContextSnapshot } from '@deepseek-ai/dsh-system-prompt'
import * as ToolSubagentControl from '@deepseek-ai/dsh-tool-subagent-control'
import { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import { resolveAdapterOptions } from '@deepseek-ai/dsh-llm-deepseek'
import { serialize } from '@deepseek-ai/dsh-llm-deepseek/src/serialize.ts'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import { MockAdapter, textResponse, toolCallResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { mountWorkingDirectoryFixture } from '../../../subagent/subagent/tests/working-directory-fixture.ts'
import TeamService from '../../agent-team/src/index.ts'
import * as toolTeam from '../src/index.ts'

function serializeRequest(request: GenerateOptions) {
  const connection = resolveAdapterOptions({ models: [{ id: request.model, systemPromptUpdate: 'in-history' }] })
  return serialize(request, connection, request.messages, new Map(), () => undefined)
}

function runtimeContextText(request: GenerateOptions) {
  const context = request.messages.findLast(message => message.source?.kind === 'runtime-context')
  return context?.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
}

const SIGNAL = new AbortController().signal
const TOOL_NAMES = [
  'spawn_teammate',
  'send_message',
  'list_agents',
  'wait_agent',
  'interrupt_agent',
  'team_task_create',
  'team_task_list',
  'team_task_get',
  'team_task_update',
].sort()

const roots: string[] = []
const contexts = new Set<Context>()
let callNumber = 0

/** Session query implementation whose search faces are outside these tests. */
class TestSessionQuery extends SessionQueryEngine {
  override searchSessions(): Promise<never> {
    return Promise.reject(new Error('session search is not configured in this test'))
  }

  override searchEvents(): Promise<never> {
    return Promise.reject(new Error('event search is not configured in this test'))
  }
}

afterEach(async () => {
  for (const ctx of contexts) await ctx.fiber.dispose()
  contexts.clear()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

async function setup(
  script: ConstructorParameters<typeof MockAdapter>[0],
  legacyControl = false,
  config: toolTeam.Config = {},
  selection?: SubagentModelSelectionSettings,
) {
  const ctx = new Context()
  contexts.add(ctx)
  await mountAgentLoopTestDependencies(ctx)
  await mountWorkingDirectoryFixture(ctx)
  const storageRoot = mkdtempSync(join(tmpdir(), 'dsh-tool-team-'))
  roots.push(storageRoot)
  await ctx.plugin(JsonlSessionPersistence, { root: storageRoot })
  await ctx.plugin(TestSessionQuery)
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(SubagentService)
  if (legacyControl) await ctx.plugin(ToolSubagentControl)
  await ctx.plugin(SubagentSpawn, { providerName: 'spawn' })
  await ctx.plugin(SubagentFork, { providerName: 'fork' })
  await ctx.plugin(TeamService)
  if (selection !== undefined) await ctx.plugin(SubagentModelSelectionConfig, selection)
  const fiber = await ctx.plugin(toolTeam, config)
  const adapter = new MockAdapter(script)
  ctx.llm.registerAdapter(['mock'], adapter)
  const lead = await ctx.agentLoop.create(SessionId('tool-team-lead'), { provider: 'mock', model: 'mock' })
  return { ctx, lead, fiber, adapter }
}

function execute(
  ctx: Context,
  agent: Agent | undefined,
  name: string,
  args: unknown,
  signal: AbortSignal = SIGNAL,
) {
  return ctx.tools.execute({
    callId: ToolCallId(`team-call-${++callNumber}`),
    name,
    arguments: args,
    signal,
    ...agent === undefined ? {} : { agent },
  })
}

function text(result: Awaited<ReturnType<typeof execute>>): string {
  return result.content.flatMap(block => block.type === 'text' ? [block.text] : []).join('')
}

function spawnedChildId(ctx: Context, lead: Agent, result: Awaited<ReturnType<typeof execute>>): SessionId {
  const parsed = JSON.parse(text(result)) as { member: { target: string } }
  const member = ctx.agentTeams.listMembers(lead).find(member => member.name === parsed.member.target)
  if (member === undefined) throw new Error('spawn_teammate target has no roster member')
  return member.id
}

async function assembly(ctx: Context, agent: Agent) {
  const scope = scopeOf(agent.ctx)
  if (scope === undefined) throw new Error('expected Agent scope')
  return ctx.systemPrompt.assemble({ scope })
}

async function runTurn(agent: Agent, text: string): Promise<void> {
  agent.followup(createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } }))
  await agent.whenIdle()
}

async function waitRunning(ctx: Context, id: SessionId): Promise<Agent> {
  return vi.waitFor(() => {
    const child = ctx.agents.get(id)
    expect(child?.status).toBe('running')
    return child!
  }, { timeout: 5_000 })
}

async function waitNoAgent(ctx: Context, id: SessionId): Promise<void> {
  await vi.waitFor(() => { expect(ctx.agents.get(id)).toBeUndefined() }, { timeout: 5_000 })
}

describe('dsh-tool-team', () => {
  it.each(['team-first', 'ordinary-first'] as const)('shares discovery across %s installation, either consumer disposal, and reload', async (order) => {
    const { ctx, lead, fiber } = await setup([], false, { modelSelectionSettings: true }, {
      enabled: true, allowedModels: [{ provider: 'mock', model: 'mock' }],
    })
    if (order === 'ordinary-first') await fiber.dispose()
    const mountOrdinary = () => lead.ctx.plugin(ToolSubagent, {
      provider: 'spawn', toolName: 'ordinary_subagent', modelSelectionSettings: true,
    })
    const ordinary = await mountOrdinary()
    const team = order === 'team-first' ? fiber : await ctx.plugin(toolTeam, { modelSelectionSettings: true })
    const first = order === 'team-first' ? team : ordinary
    const second = order === 'team-first' ? ordinary : team
    const mountFirst = order === 'team-first'
      ? () => ctx.plugin(toolTeam, { modelSelectionSettings: true })
      : mountOrdinary
    const mountSecond = order === 'team-first'
      ? mountOrdinary
      : () => ctx.plugin(toolTeam, { modelSelectionSettings: true })
    const definition = ctx.tools.get('list_subagent_models', scopeOf(lead.ctx))
    expect(definition).toBeDefined()
    const assertDiscovery = async () => {
      expect((await assembly(ctx, lead)).tools.filter(tool => tool.name === 'list_subagent_models')).toHaveLength(1)
      expect(ctx.tools.get('list_subagent_models', scopeOf(lead.ctx))).toBe(definition)
      const result = await execute(ctx, lead, 'list_subagent_models', {})
      expect(result.isError, text(result)).toBe(false)
      expect(text(result)).toContain('mock')
    }
    await assertDiscovery()
    await first.dispose()
    await assertDiscovery()
    const replacement = await mountFirst()
    await assertDiscovery()
    await second.dispose()
    await assertDiscovery()
    await replacement.dispose()
    expect(ctx.tools.get('list_subagent_models', scopeOf(lead.ctx))).toBeUndefined()
    const unavailable = await execute(ctx, lead, 'list_subagent_models', {})
    expect(unavailable.isError).toBe(true)
    expect(text(unavailable)).toContain('unknown tool')
    const last = await mountSecond()
    expect((await execute(ctx, lead, 'list_subagent_models', {})).isError).toBe(false)
    expect(lead.session.snapshotEvents().filter(event => event.type === 'subagent/model-selection-policy')).toHaveLength(1)
    await last.dispose()
    expect(ctx.tools.get('list_subagent_models', scopeOf(lead.ctx))).toBeUndefined()
  })

  it('passes teammate task metadata through the Team service to child activation', async () => {
    const { ctx, lead } = await setup(['hang'])
    const activation = vi.spyOn(ctx.subagents, 'startActivation')
    const result = await execute(ctx, lead, 'spawn_teammate', {
      name: 'task-worker', description: 'implement parser', prompt: 'Implement the parser.',
      task_kind: 'implementation', task_complexity: 'complex',
    })
    expect(result.isError, text(result)).toBe(false)
    const request = activation.mock.calls[0]?.[0].request
    expect(request?.task).toEqual({ kind: 'implementation', complexity: 'complex' })
  })

  it.each([
    { task_kind: 'implementation' },
    { task_complexity: 'simple' },
    { task_kind: 'unknown', task_complexity: 'simple' },
    { task_kind: 'extraction', task_complexity: 'unknown' },
  ])('rejects incomplete or invalid teammate classification before name reservation: %j', async (metadata) => {
    const { ctx, lead } = await setup([])
    const result = await execute(ctx, lead, 'spawn_teammate', {
      name: 'invalid-task', description: 'invalid classification', prompt: 'wait', ...metadata,
    })
    expect(result.isError).toBe(true)
    expect(ctx.agentTeams.listMembers(lead).some(member => member.name === 'invalid-task')).toBe(false)
  })

  it('allows smart fresh routing to replace stale configured and explicit routes before preflight', async () => {
    const { ctx, lead } = await setup(['hang'], false, {
      modelSelectionSettings: true, agentOptions: { provider: 'stale', model: 'unavailable', maxTokens: 300 },
    }, {
      enabled: true, allowedModels: [{ provider: 'mock', model: 'primary' }, { provider: 'mock', model: 'light' }],
      smartRouting: { enabled: true, primaryModel: { provider: 'mock', model: 'primary' }, lightweightModel: { provider: 'mock', model: 'light' } },
    })
    const result = await execute(ctx, lead, 'spawn_teammate', {
      name: 'smart-worker', description: 'extract ids', prompt: 'Extract ids from the rows.',
      provider: 'stale', model: 'unavailable', reasoning_effort: 'unsupported',
      task_kind: 'extraction', task_complexity: 'simple',
    })
    expect(result.isError, text(result)).toBe(false)
    const child = await waitRunning(ctx, spawnedChildId(ctx, lead, result))
    expect(child.options).toMatchObject({ provider: 'mock', model: 'light', maxTokens: 300 })
    expect(renderPrompt(await assembly(ctx, lead))).toContain('Decompose independent work')
  })

  it('retains the parent model for a classified fork teammate in a smart Session', async () => {
    const { ctx, lead } = await setup([textResponse('parent complete'), 'hang'], false, { modelSelectionSettings: true }, {
      enabled: true, allowedModels: [{ provider: 'mock', model: 'primary' }, { provider: 'mock', model: 'light' }],
      smartRouting: { enabled: true, primaryModel: { provider: 'mock', model: 'primary' }, lightweightModel: { provider: 'mock', model: 'light' } },
    })
    await runTurn(lead, 'Prepare a completed prefix.')
    const result = await execute(ctx, lead, 'spawn_teammate', {
      name: 'fork-worker', description: 'extract ids', prompt: 'Extract ids.', context: 'fork',
      task_kind: 'extraction', task_complexity: 'simple',
    })
    expect(result.isError, text(result)).toBe(false)
    const child = await waitRunning(ctx, spawnedChildId(ctx, lead, result))
    expect(child.options).toMatchObject({ provider: lead.options.provider, model: lead.options.model })
  })

  it('selects a Session-authorized fresh route and preflights its reasoning effort before creation', async () => {
    const { ctx, lead, adapter } = await setup(['hang'], false, { modelSelectionSettings: true }, {
      enabled: true, allowedModels: [{ provider: 'chosen', model: 'fast' }],
    })
    const chosen = new MockAdapter(['hang'], {
      efforts: [{ id: ReasoningEffortId('low'), name: 'Low' }],
      defaultEffort: ReasoningEffortId('low'),
    })
    ctx.llm.registerAdapter(['chosen'], chosen)
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'chosen-worker', description: 'chosen route', prompt: 'wait',
      provider: 'chosen', model: 'fast', reasoning_effort: 'low',
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    const child = await waitRunning(ctx, spawnedChildId(ctx, lead, spawned))
    expect(child.options).toMatchObject({ provider: 'chosen', model: 'fast', reasoningEffort: 'low' })
    await vi.waitFor(() => { expect(chosen.requests).toHaveLength(1) })
    expect(chosen.requests[0]).toMatchObject({ provider: 'chosen', model: 'fast', reasoningEffort: 'low' })
    expect(adapter.requests).toHaveLength(0)
    expect(ctx.tools.get('list_subagent_models', scopeOf(lead.ctx))).toBeDefined()
    expect(lead.session.snapshotEvents().filter(event => event.type === 'subagent/model-selection-policy'))
      .toMatchObject([{ data: { allowedModels: [{ provider: 'chosen', model: 'fast' }] } }])
    for (const [name, selection, diagnostic] of [
      ['forbidden', { provider: 'chosen', model: 'outside' }, 'not allowed for this Session'],
      ['invalid-effort', { provider: 'chosen', model: 'fast', reasoning_effort: 'absent' }, 'reasoning'],
      ['partial-route', { provider: 'chosen' }, 'must be supplied together'],
    ] as const) {
      const result = await execute(ctx, lead, 'spawn_teammate', {
        name, description: name, prompt: 'must not start', ...selection,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(diagnostic)
    }
    expect(ctx.agentTeams.listMembers(lead).map(member => member.name)).toEqual(['lead', 'chosen-worker'])
  })

  it('inherits recorded Team policy and preserves enabled and absent policy across restore', async () => {
    const allowedModels = [{ provider: 'mock', model: 'mock' }]
    const { ctx, lead } = await setup(['hang'], false, { modelSelectionSettings: true }, {
      enabled: true, allowedModels,
    })
    const preference = vi.spyOn(ctx.subagentModelSelection, 'current')
      .mockReturnValue({ enabled: false, allowedModels: [] })
    const selected = (agent: Agent): boolean =>
      Object.hasOwn(ctx.tools.get('spawn_teammate', scopeOf(agent.ctx))?.parameters.properties ?? {}, 'provider')
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'inherited-worker', description: 'inherit recorded policy', prompt: 'wait',
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    const child = await waitRunning(ctx, spawnedChildId(ctx, lead, spawned))
    expect(selected(lead)).toBe(true)
    expect(selected(child)).toBe(true)
    expect(child.session.snapshotEvents().filter(event => event.type === 'subagent/model-selection-policy'))
      .toMatchObject([{ data: { allowedModels } }])
    const recorded = Session.create(SessionId('recorded-policy-seed'))
    recorded.append('subagent/model-selection-policy', { allowedModels })
    const restored = await ctx.agents.create({
      sessionId: SessionId('restored-recorded-policy'), seed: recorded.snapshotEvents(),
    })
    expect(selected(restored.agent)).toBe(true)
    expect(restored.agent.session.snapshotEvents().filter(event => event.type === 'subagent/model-selection-policy'))
      .toHaveLength(1)
    preference.mockReturnValue({ enabled: true, allowedModels })
    const historical = await ctx.agents.create({ sessionId: SessionId('restored-empty-policy'), seed: [] })
    expect(selected(historical.agent)).toBe(false)
    expect(ctx.tools.get('list_subagent_models', scopeOf(historical.agent.ctx))).toBeUndefined()
    expect(historical.agent.session.snapshotEvents().some(event => event.type === 'subagent/model-selection-policy')).toBe(false)
    await restored.dispose()
    await historical.dispose()
  })

  it('rejects direct forced model selection while disabled without reserving a teammate', async () => {
    const { ctx, lead, adapter } = await setup(['hang'])
    const result = await execute(ctx, lead, 'spawn_teammate', {
      name: 'forbidden-worker', description: 'must not start', prompt: 'wait', provider: 'mock', model: 'other',
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('child model selection is disabled')
    expect(ctx.agentTeams.listMembers(lead).map(member => member.name)).toEqual(['lead'])
    expect(adapter.requests).toHaveLength(0)
  })

  it('selects an allowed fresh preset but rejects a fork override before reserving a name', async () => {
    const { ctx, lead, fiber } = await setup(['hang', 'hang'])
    await fiber.dispose()
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    await ctx.plugin(AgentPresets, { default: 'writer' })
    for (const id of ['writer', 'reviewer']) {
      await ctx.agentPresets.register({ id, description: `${id} persona`, plugins: [] })
    }
    await ctx.plugin(toolTeam, { agentPreset: 'writer', allowedAgentPresets: ['writer', 'reviewer'] })
    const schema = ctx.tools.get('spawn_teammate', scopeOf(lead.ctx))
    expect(schema?.parameters.properties).toMatchObject({ agent_preset: { enum: ['writer', 'reviewer'] } })
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'preset-worker', description: 'review independently', prompt: 'wait', agent_preset: 'reviewer',
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    const child = await waitRunning(ctx, spawnedChildId(ctx, lead, spawned))
    expect(child.session.header.agentPreset).toBe('reviewer')
    for (const args of [
      { name: 'bad-preset', agent_preset: 'unlisted' },
      { name: 'fork-override', context: 'fork', agent_preset: 'reviewer' },
    ]) {
      const result = await execute(ctx, lead, 'spawn_teammate', { description: 'must reject', prompt: 'wait', ...args })
      expect(result.isError).toBe(true)
    }
    const fork = await execute(ctx, lead, 'spawn_teammate', {
      name: 'fork-inherited', description: 'inherit composition', prompt: 'wait', context: 'fork',
    })
    expect(fork.isError, text(fork)).toBe(false)
    const inherited = await waitRunning(ctx, spawnedChildId(ctx, lead, fork))
    expect(inherited.session.header.agentPreset).toBeUndefined()
    expect(ctx.agentTeams.listMembers(lead).map(member => member.name)).toEqual(['lead', 'preset-worker', 'fork-inherited'])
  })

  it.each(['running', 'inactive', 'provisioning', 'failed'] as const)(
    'projects %s members consistently in creation, listing, and schemas', async (status) => {
      const { ctx, lead } = await setup([])
      const member = {
        id: SessionId('private-member-session'), name: 'reviewer', role: 'teammate' as const,
        status, description: 'review changes', diagnostics: [],
      }
      vi.spyOn(ctx.agentTeams, 'spawnTeammate').mockResolvedValue({ member })
      vi.spyOn(ctx.agentTeams, 'listMembers').mockReturnValue([member])
      const expected = {
        target: 'reviewer', role: 'teammate', status,
        description: 'review changes', diagnostics: [],
      }
      const spawned = await execute(ctx, lead, 'spawn_teammate', {
        name: 'reviewer', description: 'review changes', prompt: 'review',
      })
      const listed = await execute(ctx, lead, 'list_agents', {})
      expect(spawned.isError).toBe(false)
      expect(listed.isError).toBe(false)
      expect(JSON.parse(text(spawned))).toEqual({ member: expected })
      expect(JSON.parse(text(listed))).toEqual([expected])
      const scope = scopeOf(lead.ctx)
      const spawnSchema = ctx.tools.get('spawn_teammate', scope)?.output.schema.properties?.member
      const listSchema = ctx.tools.get('list_agents', scope)?.output.schema.items
      expect(spawnSchema?.properties?.role?.enum).toEqual(['teammate'])
      expect(listSchema?.properties?.role?.enum).toEqual(['lead', 'teammate', 'subagent'])
      for (const schema of [spawnSchema, listSchema]) {
        expect(schema?.properties).toHaveProperty('target')
        expect(schema?.properties).not.toHaveProperty('id')
        expect(schema?.properties).not.toHaveProperty('name')
        expect(schema?.properties?.status?.enum).toEqual(['running', 'inactive', 'provisioning', 'failed'])
      }
      expect(ctx.agentTeams.listMembers(lead)).toEqual([member])
    },
  )

  it.each(['running', 'inactive'] as const)('returns interrupted %s status', async (previousStatus) => {
    const { ctx, lead } = await setup([])
    const interrupt = vi.spyOn(ctx.agentTeams, 'interrupt').mockReturnValue({ previousStatus })
    const result = await execute(ctx, lead, 'interrupt_agent', { target: 'reviewer' })
    expect(JSON.parse(text(result))).toEqual({ previousStatus })
    expect(interrupt).toHaveBeenCalledWith(lead, 'reviewer')
  })

  it('omits interrupt tools and guidance for Leads and new teammates when disabled', async () => {
    const { ctx, lead, fiber } = await setup(['hang'])
    await fiber.dispose()
    await ctx.plugin(toolTeam, { interrupt: false })
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'worker', description: 'stay active', prompt: 'wait',
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    const childId = spawnedChildId(ctx, lead, spawned)
    const child = await waitRunning(ctx, childId)
    for (const agent of [lead, child]) {
      const assembled = await assembly(ctx, agent)
      expect(assembled.tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
        .toEqual(TOOL_NAMES.filter(name => name !== 'interrupt_agent'))
      expect(renderPrompt(assembled)).not.toContain('interrupt_agent')
      const result = await execute(ctx, agent, 'interrupt_agent', { target: 'worker' })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain('unknown tool "interrupt_agent"')
    }
    expect(child.status).toBe('running')
    expect((await execute(ctx, lead, 'list_agents', {})).isError).toBe(false)
    expect(ctx.agentTeams.interrupt(lead, 'worker')).toEqual({ previousStatus: 'running' })
    await waitNoAgent(ctx, childId)
  })

  it('returns the accepted inbox message id without claiming processing or completion', async () => {
    const { ctx, lead } = await setup(['hang'])
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'receipt-worker', description: 'keep working', prompt: 'wait for instructions',
    })
    const child = await waitRunning(ctx, spawnedChildId(ctx, lead, spawned))
    const sent = await execute(ctx, lead, 'send_message', { target: 'receipt-worker', message: 'progress requested' })
    const accepted = child.inbox.nextStep.at(-1)
    expect(accepted).toMatchObject({
      source: { kind: 'agent-message', form: 'relay', senderSessionId: lead.id },
      content: [{ text: 'Team message from lead:' }, { text: 'progress requested' }],
    })
    expect(JSON.parse(text(sent))).toEqual({ sent: true, messageId: accepted!.id })
    expect(child.status).toBe('running')
    const receiptSchema = ctx.tools.get('send_message', scopeOf(lead.ctx))?.output.schema
    expect(receiptSchema?.properties?.messageId).toMatchObject({ type: 'string' })
    expect(receiptSchema?.required).toContain('messageId')
    const aborted = new AbortController()
    aborted.abort(new Error('cancelled before acceptance'))
    const rejected = await execute(ctx, lead, 'send_message', {
      target: 'receipt-worker', message: 'must not be accepted',
    }, aborted.signal)
    expect(rejected.isError).toBe(true)
    expect(child.inbox.nextStep).toHaveLength(1)
    expect(text(rejected)).not.toContain('"sent":true')
  })

  it('uses returned targets for messages, interruption, and task assignment', async () => {
    const { ctx, lead } = await setup(['hang', 'hang'])
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'reviewer', description: 'review changes', prompt: 'wait for work',
    })
    const { member } = JSON.parse(text(spawned)) as { member: { target: string } }
    const childId = spawnedChildId(ctx, lead, spawned)
    const child = await waitRunning(ctx, childId)
    expect(member).not.toHaveProperty('id')
    expect(member).not.toHaveProperty('name')
    const listed = JSON.parse(text(await execute(ctx, lead, 'list_agents', {}))) as Array<{ target: string }>
    expect(listed.map(row => row.target)).toEqual(['lead', member.target])
    const created = await execute(ctx, lead, 'team_task_create', { subject: 'review', description: 'review changes' })
    const task = JSON.parse(text(created)) as { id: string; revision: number }
    const assigned = await execute(ctx, lead, 'team_task_update', {
      task_id: task.id, expected_revision: task.revision, action: 'reassign', owner: member.target,
    })
    expect(assigned.isError).toBe(false)
    expect(JSON.parse(text(assigned))).toMatchObject({ ownerName: member.target })
    const tasks = await execute(ctx, lead, 'team_task_list', { owner: listed[1]!.target })
    expect(JSON.parse(text(tasks))).toMatchObject({ tasks: [{ id: task.id, ownerName: member.target }] })
    const sent = await execute(ctx, lead, 'send_message', { target: member.target, message: 'review the diff' })
    expect(sent.isError).toBe(false)
    expect(JSON.parse(text(sent))).toEqual({ sent: true, messageId: expect.any(String) })
    const interrupted = await execute(ctx, lead, 'interrupt_agent', { target: listed[1]!.target })
    expect(interrupted.isError).toBe(false)
    await child.whenIdle()
    expect(child.status).toBe('idle')
    expect(ctx.agentTeams.interrupt(lead, member.target)).toEqual({ previousStatus: 'inactive' })
    const stored = await execute(ctx, lead, 'list_agents', {})
    expect(JSON.parse(text(stored))).toContainEqual(expect.objectContaining({ target: member.target, status: 'inactive' }))
    expect(ctx.agentTeams.listMembers(lead)[1]).toMatchObject({ id: childId, name: member.target, status: 'inactive' })
  })

  it('installs the complete scoped schema and shared-checkout policy for roots and teammates', async () => {
    const { ctx, lead } = await setup(['hang'])
    const leadAssembly = await assembly(ctx, lead)
    expect(leadAssembly.tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
      .toEqual(TOOL_NAMES)
    const leadPrompt = renderPrompt(leadAssembly)
    expect(leadPrompt).not.toContain('Smart subagent model routing is enabled')
    expect(leadPrompt).toContain('Agent Teams is available in this session\n\n')
    expect(leadPrompt).toContain('FS_STALE_VERSION')
    expect(leadPrompt).toContain('Bash, formatters, code generators, and scripts are not fully protected')
    expect(leadPrompt).toContain('Task readiness never starts an owner')
    expect(leadPrompt).toContain('returns noProgress immediately')
    expect(leadPrompt).not.toContain('Your Team role')
    expect(renderContextSnapshot(leadAssembly)).toContain('You are the Team Lead named "lead".')

    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'tool-worker',
      description: 'exercise scoped tools',
      prompt: 'stay available',
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    const childId = spawnedChildId(ctx, lead, spawned)
    const child = await waitRunning(ctx, childId)
    const childAssembly = await assembly(ctx, child)
    expect(childAssembly.tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
      .toEqual(TOOL_NAMES)
    expect(renderPrompt(childAssembly)).toBe(leadPrompt)
    expect(renderContextSnapshot(childAssembly)).toContain('You are teammate "tool-worker".')
    expect(childAssembly.contexts).toContainEqual(expect.objectContaining({ name: 'team:identity' }))
    const initialPrompt = child.session.snapshotEvents().find(event => event.type === 'user/message'
      && event.data.source.kind === 'user')
    expect(initialPrompt?.type === 'user/message'
      ? initialPrompt.data.content.flatMap(block => block.type === 'text' ? [block.text] : [])
      : []).toEqual(['stay available'])

    const denied = await execute(ctx, child, 'spawn_teammate', {
      name: 'nested', description: 'not allowed', prompt: 'no',
    })
    expect(denied.isError).toBe(true)
    expect(text(denied)).toContain('only the Team Lead')
    await execute(ctx, lead, 'interrupt_agent', { target: 'tool-worker' })
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
  })

  it.each([
    ['fresh', undefined], ['fork', undefined], ['fork', 'in-history'],
  ] as const)('records %s teammate identity with update mode %s and keeps the wire prefix', async (mode, systemPromptUpdate) => {
    const { ctx, lead, adapter } = await setup([textResponse('parent answer'), textResponse('child answer')])
    if (systemPromptUpdate !== undefined) adapter.systemPromptUpdate = systemPromptUpdate
    await runTurn(lead, 'Parent task')
    const parentRequest = serializeRequest(adapter.requests[0]!)
    const parentHistory = structuredClone(lead.session.deriveMessages())
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'reviewer', description: 'review', prompt: 'Review the work', context: mode,
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    const childId = spawnedChildId(ctx, lead, spawned)
    await waitNoAgent(ctx, childId)
    const childRequest = serializeRequest(adapter.requests[1]!)
    expect(childRequest.tools).toEqual(parentRequest.tools)
    expect(childRequest.system).toEqual(parentRequest.system)
    expect(childRequest.system).not.toContain('Your Team role')
    if (mode === 'fork') {
      expect(childRequest.messages.slice(0, parentRequest.messages.length)).toEqual(parentRequest.messages)
      expect(adapter.requests[1]!.messages.slice(0, parentHistory.length)).toEqual(parentHistory)
    } else {
      expect(JSON.stringify(childRequest.messages)).not.toContain('Parent task')
    }
    expect(runtimeContextText(adapter.requests[1]!)).toContain('You are teammate "reviewer".')
    expect(childRequest.messages.at(-1)?.content).toContainEqual({ type: 'text', text: 'Review the work' })
    await using persisted = await ctx.sessionPersistence.open(childId, 'read')
    const { events } = await persisted.read()
    const initial = events.findLast(event => event.type === 'user/message' && event.data.source.kind === 'user')
    expect(initial?.type === 'user/message' ? initial.data.content : []).toEqual([
      { type: 'text', text: 'Review the work' },
    ])
  })

  it('reuses unchanged Lead identity in an ordinary Lead fork', async () => {
    const { ctx, lead, adapter } = await setup([textResponse('parent answer'), textResponse('fork answer')])
    await runTurn(lead, 'Parent task')
    const seed = lead.session.snapshotEvents()
    const childId = SessionId('ordinary-team-fork')
    const handle = await ctx.agents.create({
      sessionId: childId,
      seed,
      inheritedEventCount: SessionLogOffset(seed.length),
      meta: { parentSession: lead.id, isSeeded: true },
      agentOptions: { provider: 'mock', model: 'mock' },
      signal: SIGNAL,
    })
    await runTurn(handle.agent, 'Continue independently')
    const parentRequest = serializeRequest(adapter.requests[0]!)
    const childRequest = serializeRequest(adapter.requests[1]!)
    expect(childRequest.tools).toEqual(parentRequest.tools)
    expect(childRequest.messages.slice(0, parentRequest.messages.length)).toEqual(parentRequest.messages)
    expect(childRequest.messages.at(-1)?.content).toContainEqual({ type: 'text', text: 'Continue independently' })
    expect(JSON.stringify(childRequest.messages)).not.toContain('system-reminder')
    expect(handle.agent.session.snapshotEvents().slice(0, seed.length)).toEqual(seed)
    expect(ctx.agentTeams.listMembers(handle.agent).map(member => member.name)).toEqual(['lead'])
    await handle.dispose()
  })

  it.each([undefined, 'in-history'] as const)('appends current Lead identity to a teammate fork with update mode %s', async (systemPromptUpdate) => {
    const { ctx, lead, adapter } = await setup([textResponse('review done'), textResponse('lead notified'), textResponse('fork answer')])
    if (systemPromptUpdate !== undefined) adapter.systemPromptUpdate = systemPromptUpdate
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'reviewer', description: 'review', prompt: 'Review the work',
    })
    const teammateId = spawnedChildId(ctx, lead, spawned)
    await waitNoAgent(ctx, teammateId)
    await using persisted = await ctx.sessionPersistence.open(teammateId, 'read')
    const { events: seed } = await persisted.read()
    const handle = await ctx.agents.create({
      sessionId: SessionId('fork-from-teammate'),
      seed,
      inheritedEventCount: SessionLogOffset(seed.length),
      meta: { parentSession: teammateId, isSeeded: true },
      agentOptions: { provider: 'mock', model: 'mock' },
      signal: SIGNAL,
    })
    try {
      const inheritedHistory = structuredClone(handle.agent.session.deriveMessages())
      await runTurn(handle.agent, 'Continue independently')
      const original = serializeRequest(adapter.requests.find(request => request.sessionId === teammateId)!)
      const forkRequest = adapter.requests.find(request => request.sessionId === handle.agent.id)!
      const fork = serializeRequest(forkRequest)
      expect(fork.tools).toEqual(original.tools)
      expect(fork.messages.slice(0, original.messages.length)).toEqual(original.messages)
      expect(forkRequest.messages.slice(0, inheritedHistory.length)).toEqual(inheritedHistory)
      expect(fork.messages.at(-1)?.content).toContainEqual({ type: 'text', text: 'Continue independently' })
      expect(runtimeContextText(forkRequest)).toContain('You are the Team Lead named "lead".')
      expect(handle.agent.session.snapshotEvents().slice(0, seed.length)).toEqual(seed)
    } finally {
      await handle.dispose()
    }
  })

  it('restores compacted identity and does not repeat an unchanged retained snapshot', async () => {
    const { ctx, lead, adapter } = await setup([
      toolCallResponse('first-list', 'list_agents', {}),
      toolCallResponse('second-list', 'list_agents', {}),
      textResponse('done'),
    ])
    ctx.on('agent/pre-step', async ({ agent, step }, next) => {
      if (step === 3) {
        const identity = agent.session.snapshotEvents().find(event => event.type === 'user/message'
          && event.data.source.kind === 'runtime-context')
        if (identity === undefined) throw new Error('expected teammate runtime context')
        agent.session.append('user/message', createUserMessage({
          content: [{ type: 'text', text: 'Compacted earlier context.' }],
          source: { kind: 'test-compaction' },
        }), {
          surfaceOp: { op: 'replace', startSeq: identity.seq, endSeq: identity.seq },
          sourceEventSeqs: [identity.seq],
        })
      }
      return next()
    })
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'reviewer', description: 'review', prompt: 'Review the work',
    })
    const childId = spawnedChildId(ctx, lead, spawned)
    await waitNoAgent(ctx, childId)
    for (const request of adapter.requests.filter(request => request.sessionId === childId)) {
      const snapshots = request.messages.filter(message => message.source?.kind === 'runtime-context')
      expect(snapshots).toHaveLength(1)
      expect(runtimeContextText(request)).toContain('You are teammate "reviewer".')
    }
    await using persisted = await ctx.sessionPersistence.open(childId, 'read')
    const { events } = await persisted.read()
    expect(events.filter(event => event.type === 'user/message'
      && event.data.source.kind === 'runtime-context')).toHaveLength(2)
  })

  it.each(['reject', 'empty', 'abort'] as const)('does not revive a teammate step after %s', async (mode) => {
    const { ctx, lead, adapter } = await setup([])
    ctx.on('agent/pre-step', async ({ agent }, next) => {
      const decision = await next()
      if (agent === lead) return decision
      if (mode === 'reject') return { kind: 'reject' }
      if (mode === 'abort') agent.cancel({ kind: 'user' })
      return { kind: 'enter', messages: [] }
    })
    await execute(ctx, lead, 'spawn_teammate', {
      name: 'reviewer', description: 'review', prompt: 'Review the work',
    })
    const childId = SessionId(ctx.agentTeams.listMembers(lead).find(member => member.name === 'reviewer')!.id)
    await waitNoAgent(ctx, childId)
    expect(adapter.requests.filter(request => request.sessionId === childId)).toEqual([])
    await using persisted = await ctx.sessionPersistence.open(childId, 'read')
    const { events } = await persisted.read()
    expect(events.filter(event => event.type === 'user/message'
      && event.data.source.kind === 'user')).toEqual([])
  })

  it('keeps required Team identities when optional runtime context is suppressed', async () => {
    const { ctx, lead, adapter } = await setup([textResponse('worker done')])
    ctx.systemPrompt.suppressRuntimeContext()
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'reviewer', description: 'review', prompt: 'Review the work',
    })
    expect(spawned.isError, text(spawned)).toBe(false)
    await waitNoAgent(ctx, spawnedChildId(ctx, lead, spawned))
    expect(renderContextSnapshot(await assembly(ctx, lead))).toContain('You are the Team Lead named "lead".')
    expect(runtimeContextText(adapter.requests[0]!)).toContain('You are teammate "reviewer".')
  })

  it('returns actionable no-progress output and renders structured wait cancellation', async () => {
    const inactiveSetup = await setup([textResponse('worker done')])
    const inactiveSpawn = await execute(inactiveSetup.ctx, inactiveSetup.lead, 'spawn_teammate', {
      name: 'inactive-worker', description: 'finish immediately', prompt: 'finish',
    })
    const inactiveId = spawnedChildId(inactiveSetup.ctx, inactiveSetup.lead, inactiveSpawn)
    await waitNoAgent(inactiveSetup.ctx, inactiveId)
    const noProgress = await execute(inactiveSetup.ctx, inactiveSetup.lead, 'wait_agent', { timeout_ms: 3_600_000 })
    expect(noProgress.isError).toBe(false)
    expect(JSON.parse(text(noProgress))).toEqual({
      timedOut: false,
      noProgress: {
        reason: 'no-active-peer',
        message: 'No other Team member is running or provisioning. wait_agent cannot make progress or wake inactive teammates. Re-list with list_agents and team_task_list, then use send_message to wake each required inactive teammate before waiting again.',
      },
    })
    for (const timeout_ms of [9_999, 3_600_001, Number.MAX_SAFE_INTEGER + 1]) {
      const invalid = await execute(inactiveSetup.ctx, inactiveSetup.lead, 'wait_agent', { timeout_ms })
      expect(invalid.isError).toBe(true)
      expect(text(invalid)).toContain('timeoutMs must be an integer from 10000 through 3600000')
    }

    const activeSetup = await setup(['hang'])
    const activeSpawn = await execute(activeSetup.ctx, activeSetup.lead, 'spawn_teammate', {
      name: 'active-worker', description: 'stay active', prompt: 'wait',
    })
    const activeId = spawnedChildId(activeSetup.ctx, activeSetup.lead, activeSpawn)
    await waitRunning(activeSetup.ctx, activeId)
    const controller = new AbortController()
    const waiting = execute(activeSetup.ctx, activeSetup.lead, 'wait_agent', { timeout_ms: 10_000 }, controller.signal)
    await new Promise(resolve => setTimeout(resolve, 0))
    controller.abort({ kind: 'user' })
    const aborted = await waiting
    expect(aborted.isError).toBe(true)
    expect(text(aborted)).toBe("Error: wait_agent aborted: { kind: 'user' }")
    await execute(activeSetup.ctx, activeSetup.lead, 'interrupt_agent', { target: 'active-worker' })
    await waitNoAgent(activeSetup.ctx, activeId)
  })

  it('adapts roster, mailbox, wait, and task CAS operations to canonical JSON', async () => {
    const { ctx, lead } = await setup(['hang', textResponse('lead received wakeup')])
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'json-worker', description: 'json worker', prompt: 'wait', context: 'fresh',
    })
    const childId = spawnedChildId(ctx, lead, spawned)
    const child = await waitRunning(ctx, childId)

    const roster = await execute(ctx, child, 'list_agents', {})
    expect(JSON.parse(text(roster))).toMatchObject([
      { target: 'lead', role: 'lead' },
      { target: 'json-worker', role: 'teammate' },
    ])
    // Every Team result reaches the model as compact JSON: indentation would
    // spend tokens on every roster, task, and receipt without adding meaning.
    expect(text(roster)).toBe(JSON.stringify(JSON.parse(text(roster))))
    const peer = await execute(ctx, child, 'send_message', { target: 'lead', message: 'progress report' })
    expect(peer.isError).toBe(false)
    expect(JSON.parse(text(peer))).toEqual({ sent: true, messageId: expect.any(String) })
    const followup = await execute(ctx, child, 'send_message', { target: 'lead', message: 'review the report' })
    expect(followup.isError).toBe(false)
    expect(JSON.parse(text(followup))).toEqual({ sent: true, messageId: expect.any(String) })
    await lead.whenIdle()

    const created = await execute(ctx, lead, 'team_task_create', {
      subject: 'tool task',
      description: 'created through tool',
      blocked_by: [],
      write_scopes: ['src/team'],
    })
    const task = JSON.parse(text(created)) as { id: string; revision: number }
    const listed = await execute(ctx, child, 'team_task_list', { ready: true, limit: 1 })
    expect(JSON.parse(text(listed))).toMatchObject({ tasks: [{ id: task.id, ready: true }] })
    const read = await execute(ctx, child, 'team_task_get', { task_id: task.id })
    expect(JSON.parse(text(read))).toMatchObject({ id: task.id, revision: 1 })
    const claimed = await execute(ctx, child, 'team_task_update', {
      task_id: task.id,
      expected_revision: task.revision,
      action: 'claim',
    })
    expect(JSON.parse(text(claimed))).toMatchObject({ status: 'in_progress', ownerName: 'json-worker' })
    const stale = await execute(ctx, lead, 'team_task_update', {
      task_id: task.id,
      expected_revision: task.revision,
      action: 'delete',
    })
    expect(stale.isError).toBe(true)
    expect(text(stale)).toContain('stale team task')

    const wait = execute(ctx, lead, 'wait_agent', { timeout_ms: 10_000 })
    const completedCall = new Promise<Awaited<ReturnType<typeof execute>>>((resolve, reject) => {
      setTimeout(() => {
        void execute(ctx, child, 'team_task_update', {
          task_id: task.id,
          expected_revision: 2,
          action: 'complete',
        }).then(resolve, reject)
      }, 0)
    })
    await expect(wait).resolves.toMatchObject({ isError: false })
    expect((await completedCall).isError).toBe(false)

    const childInterrupt = await execute(ctx, child, 'interrupt_agent', { target: 'json-worker' })
    expect(childInterrupt.isError).toBe(true)
    await execute(ctx, lead, 'interrupt_agent', { target: 'json-worker' })
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
  })

  it('adapts optional task filters, mutations, pagination, and default waiting', async () => {
    const { ctx, lead } = await setup(['hang'])
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'fork-worker', description: 'fork worker', prompt: 'stay active', context: 'fork',
    })
    const childId = spawnedChildId(ctx, lead, spawned)
    await waitRunning(ctx, childId)

    const firstResult = await execute(ctx, lead, 'team_task_create', {
      subject: 'first', description: 'first task',
    })
    const secondResult = await execute(ctx, lead, 'team_task_create', {
      subject: 'second', description: 'second task',
    })
    const first = JSON.parse(text(firstResult)) as { id: string; revision: number }
    const second = JSON.parse(text(secondResult)) as { id: string; revision: number }
    const claimed = await execute(ctx, lead, 'team_task_update', {
      task_id: first.id, expected_revision: first.revision, action: 'claim',
    })
    const claim = JSON.parse(text(claimed)) as { revision: number }

    expect(JSON.parse(text(await execute(ctx, lead, 'team_task_list', {
      status: 'in_progress', owner: 'lead', cursor: 0, limit: 1,
    })))).toMatchObject({ tasks: [{ id: first.id }] })
    expect(JSON.parse(text(await execute(ctx, lead, 'team_task_list', {
      owner: 'unowned', limit: 1,
    })))).toMatchObject({ tasks: [{ id: second.id }] })
    expect(JSON.parse(text(await execute(ctx, lead, 'team_task_list', {
      cursor: 0, limit: 1,
    })))).toMatchObject({ nextCursor: 1 })
    expect(JSON.parse(text(await execute(ctx, lead, 'team_task_list', {
      cursor: 1,
    })))).not.toHaveProperty('nextCursor')
    expect((await execute(ctx, lead, 'team_task_list', { cursor: -1 })).isError).toBe(true)
    expect((await execute(ctx, lead, 'team_task_list', { limit: 101 })).isError).toBe(true)

    const edited = await execute(ctx, lead, 'team_task_update', {
      task_id: first.id,
      expected_revision: claim.revision,
      action: 'edit',
      subject: 'edited',
      description: 'edited description',
      write_scopes: ['src/team'],
    })
    const edit = JSON.parse(text(edited)) as { revision: number }
    const dependencies = await execute(ctx, lead, 'team_task_update', {
      task_id: first.id,
      expected_revision: edit.revision,
      action: 'set_dependencies',
      blocked_by: [second.id],
    })
    expect(dependencies.isError).toBe(false)
    const dependency = JSON.parse(text(dependencies)) as { revision: number }
    expect((await execute(ctx, lead, 'team_task_update', {
      task_id: first.id,
      expected_revision: dependency.revision,
      action: 'reassign',
      owner: 'fork-worker',
    })).isError).toBe(true)

    const wait = execute(ctx, lead, 'wait_agent', {})
    const wake = new Promise<Awaited<ReturnType<typeof execute>>>((resolve, reject) => {
      setTimeout(() => {
        void execute(ctx, lead, 'team_task_create', {
          subject: 'wake', description: 'wake default wait',
        }).then(resolve, reject)
      }, 0)
    })
    expect((await wait).isError).toBe(false)
    expect((await wake).isError).toBe(false)

    await execute(ctx, lead, 'interrupt_agent', { target: 'fork-worker' })
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
  })

  it('removes and reinstalls every scoped registration across plugin HMR without stopping the child', async () => {
    const { ctx, lead, fiber } = await setup(['hang'])
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'hmr-worker', description: 'hmr worker', prompt: 'wait',
    })
    const childId = spawnedChildId(ctx, lead, spawned)
    const child = await waitRunning(ctx, childId)

    await fiber.dispose()
    expect((await assembly(ctx, lead)).tools.map(schema => schema.name).some(name => TOOL_NAMES.includes(name))).toBe(false)
    expect((await assembly(ctx, child)).tools.map(schema => schema.name).some(name => TOOL_NAMES.includes(name))).toBe(false)
    expect(ctx.agents.get(childId)).toBe(child)
    for (const agent of [lead, child]) {
      expect((await assembly(ctx, agent)).contexts.some(context => context.name === 'team:identity')).toBe(false)
    }

    const disabled = await ctx.plugin(toolTeam, { interrupt: false })
    for (const agent of [lead, child]) {
      const assembled = await assembly(ctx, agent)
      expect(assembled.tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
        .toEqual(TOOL_NAMES.filter(name => name !== 'interrupt_agent'))
      expect(renderPrompt(assembled)).not.toContain('interrupt_agent')
    }
    expect(child.status).toBe('running')
    await disabled.dispose()

    const replacement = await ctx.plugin(toolTeam)
    expect((await assembly(ctx, lead)).tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
      .toEqual(TOOL_NAMES)
    expect((await assembly(ctx, child)).tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
      .toEqual(TOOL_NAMES)
    await execute(ctx, lead, 'interrupt_agent', { target: 'hmr-worker' })
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
    await replacement.dispose()
  })

  it('installs the shared board and a subagent identity before an ordinary expert first requests work', async () => {
    const { ctx, lead, adapter } = await setup([
      toolCallResponse('expert-list', 'team_task_list', {}), textResponse('reviewed'),
    ])
    await ctx.agentTeams.createTask(lead, { subject: 'Root board', description: 'Visible to the expert' })
    const expert = await ctx.subagents.startActivation({
      provider: 'spawn', delivery: 'caller', label: 'expert:reviewer', signal: SIGNAL,
      request: { parent: lead, prompt: [{ type: 'text', text: 'Check the board' }] },
    })
    await expert.result
    const requests = adapter.requests.filter(request => request.sessionId === expert.childId)
    const first = requests[0]!
    expect(first.tools?.map(tool => tool.name)).toContain('team_task_list')
    expect(runtimeContextText(first)).toContain(`subagent:${expert.childId}`)
    expect(runtimeContextText(first)).not.toContain('You are the Team Lead')
    expect(JSON.stringify(requests[1]!.messages)).toContain('Visible to the expert')
  })

  it('lists distinct send targets while two experts with the same label are running', async () => {
    const { ctx, lead } = await setup(['hang', 'hang'])
    const label = 'expert:reviewer'
    const start = async () => waitRunning(ctx, (await ctx.subagents.startActivation({
      provider: 'spawn', delivery: 'caller', label, signal: SIGNAL,
      request: { parent: lead, prompt: [{ type: 'text', text: 'review' }] },
    })).childId)
    const first = await start()
    const second = await start()
    const list = await execute(ctx, lead, 'list_agents', {})
    const rows = JSON.parse(text(list)) as Array<{ role: string; description?: string; target: string }>
    const experts = rows.filter(row => row.role === 'subagent')
    expect(experts).toMatchObject([
      { description: label, target: `subagent:${first.id}`, status: 'running' },
      { description: label, target: `subagent:${second.id}`, status: 'running' },
    ])
    expect(ctx.tools.get('list_agents', scopeOf(lead.ctx))?.output.schema.items?.properties?.role?.enum).toContain('subagent')
    const send = (target: string) => execute(ctx, lead, 'send_message', { target, message: 'review again' })
    expect((await send(label)).isError).toBe(true)
    expect(JSON.parse(text(await send(experts[1]!.target)))).toEqual({ sent: true, messageId: expect.any(String) })
    expect(first.inbox.nextStep).toHaveLength(0)
    expect(second.inbox.nextStep.at(-1)).toMatchObject({ content: [{ text: 'Team message from lead:' }, { text: 'review again' }] })
    expect(renderPrompt(await assembly(ctx, lead))).toContain('subagent:<')
    expect((await assembly(ctx, lead)).tools.find(tool => tool.name === 'send_message')?.parameters).toMatchObject({
      properties: { target: { description: expect.stringContaining('subagent:<') } },
    })
    await ctx.subagents.drainDescendants([lead])
  })

  it('mounts a scoped Team on its root and its experts only, including a plugin reload', async () => {
    const { ctx, lead, fiber } = await setup(['hang'])
    await fiber.dispose()
    const other = await ctx.agents.create({ sessionId: SessionId('separate-root') })
    const mount = () => lead.ctx.plugin(toolTeam)
    const scoped = await mount()
    const expert = await waitRunning(ctx, (await ctx.subagents.startActivation({
      provider: 'spawn', delivery: 'caller', label: 'reviewer', signal: SIGNAL,
      request: { parent: lead, prompt: [{ type: 'text', text: 'review' }] },
    })).childId)
    const hasBoard = async (agent: Agent) => (await assembly(ctx, agent)).tools.some(tool => tool.name === 'team_task_list')
    expect(await hasBoard(lead)).toBe(true)
    expect(await hasBoard(other.agent)).toBe(false)
    expect(await hasBoard(expert)).toBe(true)
    await scoped.dispose()
    expect(await hasBoard(expert)).toBe(false)
    await mount()
    expect(await hasBoard(expert)).toBe(true)
    expect(await hasBoard(other.agent)).toBe(false)
    await ctx.subagents.drainDescendants([lead])
    await other.dispose()
  })

  it('shadows legacy global control names only inside Team member scopes', async () => {
    const { ctx, lead, fiber } = await setup([], true)
    const teamSchema = (await assembly(ctx, lead)).tools.find(schema => schema.name === 'send_message')
    expect(JSON.stringify(teamSchema)).toContain('target')
    expect(JSON.stringify(teamSchema)).not.toContain('subagent_id')

    await fiber.dispose()
    const legacySchema = (await assembly(ctx, lead)).tools.find(schema => schema.name === 'send_message')
    expect(JSON.stringify(legacySchema)).toContain('agent_id')
  })

  it('rolls back partial scoped installation after a same-scope collision', async () => {
    const { ctx, lead, fiber } = await setup([])
    await fiber.dispose()
    lead.ctx.tools.register(defineContentToolFixture({
      name: 'spawn_teammate',
      description: 'intentional collision',
      parameters: {},
      async execute() { return [{ type: 'text', text: 'collision' }] },
    }))

    await expect(ctx.plugin(toolTeam)).rejects.toThrow(/already registered/u)
    const assembled = await assembly(ctx, lead)
    expect(assembled.tools.filter(schema => TOOL_NAMES.includes(schema.name)).map(schema => schema.name))
      .toEqual(['spawn_teammate'])
    expect(assembled.contexts.some(context => context.name === 'team:identity')).toBe(false)
  })

  it('resolves direct-apply defaults without Loader schema normalization', async () => {
    const { ctx, lead, fiber, adapter } = await setup([textResponse('ordinary child')])
    await fiber.dispose()
    toolTeam.apply(ctx, {})
    expect((await assembly(ctx, lead)).tools.map(schema => schema.name).filter(name => TOOL_NAMES.includes(name)).sort())
      .toEqual(TOOL_NAMES)
    const ordinary = await ctx.subagents.startActivation({
      delivery: 'parent',
      provider: 'spawn',
      label: 'ordinary child',
      request: { prompt: [{ type: 'text', text: 'finish' }], parent: lead },
      signal: SIGNAL,
    })
    await vi.waitFor(() => { expect(ctx.agents.get(ordinary.childId)).toBeUndefined() }, { timeout: 5_000 })
    const request = adapter.requests.find(request => request.sessionId === ordinary.childId)
    expect(request).toBeDefined()
    expect(JSON.stringify(request?.messages)).not.toContain('You are the Team Lead')
  })

  it.each([true, false])('reinstalls Team scope with interrupt=%s before a cold-resumed request', async (interrupt) => {
    const { ctx, lead, adapter, fiber } = await setup([textResponse('first'), textResponse('lead received settlement'), 'hang'])
    await fiber.dispose()
    await ctx.plugin(toolTeam, { interrupt })
    const spawned = await execute(ctx, lead, 'spawn_teammate', {
      name: 'cold-worker', description: 'cold worker', prompt: 'finish once',
    })
    const childId = spawnedChildId(ctx, lead, spawned)
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
    expect(await ctx.subagents.listChildren(lead.id)).toContainEqual(expect.objectContaining({
      id: childId,
      mode: 'continuable',
    }))
    await vi.waitFor(() => {
      expect(adapter.requests.filter(request => request.sessionId === lead.id)).toHaveLength(1)
    })
    await lead.whenIdle()

    const receipt = await ctx.agentTeams.sendMessage(lead, {
      target: 'cold-worker',
      content: [{ type: 'text', text: 'resume with Team scope' }],
      signal: SIGNAL,
    })
    expect(receipt.messageId).toEqual(expect.any(String))
    const resumed = await waitRunning(ctx, childId)
    expect((await assembly(ctx, resumed)).tools.map(schema => schema.name)
      .filter(name => TOOL_NAMES.includes(name)).sort()).toEqual(TOOL_NAMES.filter(name => interrupt || name !== 'interrupt_agent'))
    expect(renderPrompt(await assembly(ctx, resumed)).includes('interrupt_agent')).toBe(interrupt)
    expect(renderContextSnapshot(await assembly(ctx, resumed))).toContain('You are teammate "cold-worker".')
    const childRequests = () => adapter.requests.filter(request => request.messages.some(message => message.role === 'user'
      && message.content.some(block => block.type === 'text' && block.text.includes('You are teammate "cold-worker".'))))
    await vi.waitFor(() => { expect(childRequests()).toHaveLength(2) })
    const firstMessages = childRequests()[0]!.messages
    expect(childRequests()[1]!.messages.slice(0, firstMessages.length)).toEqual(firstMessages)
    expect(resumed.session.snapshotEvents().filter(event => event.type === 'user/message'
      && event.data.source.kind === 'user')).toHaveLength(1)
    ctx.agentTeams.interrupt(lead, 'cold-worker')
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
  })

  it('fails safely without a calling Agent and has the function-plugin export shape', async () => {
    const { ctx } = await setup([])
    const result = await execute(ctx, undefined, 'list_agents', {})
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('unknown tool "list_agents"')
    expect('default' in toolTeam).toBe(false)
    expect(toolTeam.name).toBe('tool-agent-team')
    expect(toolTeam.inject).toEqual(['agents', 'agentTeams', 'tools', 'systemPrompt', 'subagents', 'sessionProjections', 'subagentModelDiscovery'])
  })

  it('uses configured fresh and fork provider names', async () => {
    const { ctx, lead, fiber } = await setup([textResponse('custom')])
    await fiber.dispose()
    await ctx.plugin(SubagentSpawn, { providerName: 'team-fresh' })
    await ctx.plugin(toolTeam, { freshProvider: 'team-fresh', forkProvider: 'fork' })
    const result = await execute(ctx, lead, 'spawn_teammate', {
      name: 'custom-provider', description: 'custom provider', prompt: 'go',
    })
    expect(result.isError).toBe(false)
    const childId = spawnedChildId(ctx, lead, result)
    await vi.waitFor(() => { expect(ctx.agents.get(childId)).toBeUndefined() }, { timeout: 5_000 })
    expect(ctx.agentTeams.listMembers(lead)[1]).toMatchObject({ provider: 'team-fresh' })
  })
})
