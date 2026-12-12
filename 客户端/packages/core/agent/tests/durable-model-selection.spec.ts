/** Durable model choices remain available before a selected model is requested. */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { unsupportedInbox } from '@deepseek-ai/dsh-agent-loop-testkit'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { AgentModel, agentEvents, assembleContextFor, installModelSelection, modelSelectionProjectionDefinition, type Agent } from '../src/index.ts'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'

const contexts: Context[] = []
afterEach(async () => {
  await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

async function modelFor(session: Session) {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(SessionProjectionRegistry)
  expect(modelSelectionProjectionDefinition).toBeDefined()
  ctx.sessionProjections.register(modelSelectionProjectionDefinition)
  const model = new AgentModel(() => {
    const state = ctx.sessionProjections.stateOf(session, 'modelSelection')
    if (state === undefined) throw new Error('model selection projection is unavailable')
    return state
  }, session, { provider: 'alpha', model: 'initial' })
  return { model, ctx }
}

function agentFor(session: Session, model: AgentModel, ctx: Context): Agent {
  const unsupportedDriver = (): never => { throw new Error('this test Agent does not support driving a turn') }
  return {
    id: session.id,
    options: {},
    session,
    model,
    ctx,
    inbox: unsupportedInbox(),
    status: 'idle',
    send: unsupportedDriver,
    followup: unsupportedDriver,
    steer: unsupportedDriver,
    inject: unsupportedDriver,
    cancel: unsupportedDriver,
    runMaintenance: unsupportedDriver,
    whenIdle: unsupportedDriver,
  }
}

describe('AgentModel', () => {
  it('exposes the pending durable model to legacy current-model readers', async () => {
    const session = Session.create(SessionId('pending-model-reader'))
    const { model, ctx } = await modelFor(session)
    const agent = agentFor(session, model, ctx)
    installModelSelection(ctx)
    model.select({ provider: 'beta', model: 'next' })
    expect(agentEvents(ctx, agent).waterfall('agent/current-model', {}, () => undefined))
      .toEqual({ provider: 'beta', model: 'next' })
  })

  it('keeps a captured step route while a later selection changes', async () => {
    const session = Session.create(SessionId('fixed-model-step'))
    session.append('request/header', { header: { config: { provider: 'alpha', model: 'old' } }, reason: 'initial' })
    const { model, ctx } = await modelFor(session)
    await ctx.plugin(SystemPrompt)
    const agent = agentFor(session, model, ctx)
    const selected = { provider: 'beta', model: 'small' }
    model.select(selected)
    installModelSelection(ctx)
    const assembled = await ctx.systemPrompt.assemble({ ...assembleContextFor(agent), modelSelection: selected })
    model.select({ provider: 'gamma', model: 'next' })
    expect(assembled.variables).toMatchObject({ provider: 'beta', model: 'small' })
    await expect(agentEvents(ctx, agent).waterfall('agent/request', {
      turn: 1, step: 1, signal: new AbortController().signal,
    }, () => Promise.resolve({ provider: 'alpha', model: 'old', reasoningEffort: ReasoningEffortId('high') })))
      .resolves.toEqual({ provider: 'beta', model: 'small' })
  })

  it('retires only a matching choice and does not pin adapter-derived effort', async () => {
    const session = Session.create(SessionId('selection-header-defaults'))
    const { model, ctx } = await modelFor(session)
    model.select({ provider: 'beta', model: 'next' })
    session.append('request/header', { header: { config: { provider: 'alpha', model: 'older' } }, reason: 'initial' })
    expect(model.current()).toEqual({ provider: 'beta', model: 'next' })
    session.append('request/header', { header: {
      config: { provider: 'beta', model: 'next', reasoningEffort: ReasoningEffortId('high') },
      adapterDefaults: { reasoningEffort: true },
    }, reason: 'change' })
    expect(ctx.sessionProjections.stateOf(session, 'modelSelection')).toEqual({
      lastUsed: { provider: 'beta', model: 'next' }, pending: null,
    })
    expect(model.current()).toEqual({ provider: 'beta', model: 'next' })
    model.select({ provider: 'beta', model: 'next', reasoningEffort: ReasoningEffortId('high') })
    expect(model.current()).toEqual({ provider: 'beta', model: 'next', reasoningEffort: 'high' })
  })

  it('records a choice once and restores it before a request uses it', async () => {
    const session = Session.create(SessionId('durable-model-choice'))
    const { model } = await modelFor(session)
    expect(model.current()).toEqual({ provider: 'alpha', model: 'initial' })
    model.select({ provider: 'beta', model: 'small', reasoningEffort: ReasoningEffortId('high') })
    model.select({ provider: 'beta', model: 'small', reasoningEffort: ReasoningEffortId('high') })
    expect(session.seq).toBe(1)
    const selection = session.snapshotEvents()[0]!
    expect(selection).toMatchObject({ type: 'model/selection', data: {
      provider: 'beta', model: 'small', reasoningEffort: 'high',
    } })
    expect(session.deriveMessages()).toEqual([])
    const restored = Session.create(session.id, session.snapshotEvents())
    const resumed = await modelFor(restored)
    expect(resumed.model.current()).toEqual({ provider: 'beta', model: 'small', reasoningEffort: 'high' })
  })
})
