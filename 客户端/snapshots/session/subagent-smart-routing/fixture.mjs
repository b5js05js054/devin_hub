/** Observe routing through the ordinary tool; replay responses remain owned by Session JSONL. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export const name = 'smart-routing-evidence'
export const inject = ['agentPresets', 'llm', 'subagents', 'tools']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Shipped headless Host with JSONL replay. */
export function apply(ctx) {
  const configs = JSON.parse(readFileSync(new URL('./request-configs.expected.json', import.meta.url), 'utf8'))
  const primaryModel = { provider: 'smart-primary', model: 'deepseek-v4-pro' }
  const lightweightModel = { provider: 'smart-light', model: 'deepseek-v4-flash' }
  const policy = { allowedModels: [primaryModel, lightweightModel], smartRouting: { primaryModel, lightweightModel } }
  const roles = new Map()
  const agents = new Map()
  const calls = [0, 0, 0]
  let delegated = 0

  // Preserve the pre-inheritance durable policy while new settings normalize primary to session.
  ctx.on('agent/created', ({ agent }) => {
    if (agent.session.header.parentSession === undefined) agent.session.append('subagent/model-selection-policy', policy)
  }, { prepend: true })

  ctx.on('agent/created', async ({ agent }) => {
    if (agent.session.header.parentSession === undefined) await ctx.agentPresets.select(agent, 'parent')
    const descriptor = agent.session.snapshotEvents().find(event => event.type === 'subagent/descriptor')
    const role = descriptor === undefined ? 0 : descriptor.data.label === 'Extract sample card color' ? 1 : 2
    assert.ok(![...roles.values()].includes(role), 'Exactly one parent and two distinct child roles are created')
    roles.set(agent.id, role)
    agents.set(agent.id, agent)
    agent.ctx.tools.restrict({ allow: [] })
    if (role > 0) {
      assert.equal(descriptor.data.provider, 'spawn')
      assert.equal(descriptor.data.agentProvider, configs[role].provider)
      assert.equal(descriptor.data.agentModel, configs[role].model)
      assert.equal(descriptor.data.agentReasoningEffort, configs[role].reasoningEffort)
    }
  })

  // Join each real activation before the parent proceeds so notification ordering stays portable.
  ctx.on('tools/execute', async (exec, next) => {
    if (exec.name !== 'subagent' || roles.get(exec.agent?.id) !== 0) return next()
    const metadata = [
      { task_kind: 'extraction', task_complexity: 'simple' },
      { task_kind: 'implementation', task_complexity: 'complex' },
    ][delegated++]
    assert.ok(metadata, 'Only the two decomposed tasks are delegated')
    assert.equal(exec.arguments.task_kind, metadata.task_kind)
    assert.equal(exec.arguments.task_complexity, metadata.task_complexity)
    for (const field of ['provider', 'model', 'reasoning_effort']) assert.equal(exec.arguments[field], undefined)
    const result = await next()
    assert.equal(result.isError, false, JSON.stringify(result.content))
    await ctx.subagents.waitForChildren(exec.agent)
    return result
  })

  ctx.on('llm/stream', async function* (request, next) {
    const role = roles.get(request.sessionId)
    assert.notEqual(role, undefined, 'Every request belongs to a recorded parent or child')
    assert.deepEqual(agents.get(request.sessionId).session.snapshotEvents().find(event => event.type === 'subagent/model-selection-policy')?.data, policy)
    assert.ok(++calls[role] <= (role === 0 ? 3 : 1), 'No separate classifier model request is made')
    const config = Object.fromEntries(['provider', 'model', 'reasoningEffort', 'maxTokens']
      .flatMap(key => request[key] === undefined ? [] : [[key, request[key]]]))
    assert.deepEqual(config, configs[role])
    if (role === 0) {
      assert.deepEqual(request.tools.map(tool => tool.name).sort(), ['list_subagent_models', 'subagent'])
      const schema = request.tools.find(tool => tool.name === 'subagent')
      assert.match(schema.description, /Decompose independent work before delegation/)
      assert.match(schema.description, /do not start a separate classification model call/)
      assert.deepEqual(schema.parameters.properties.task_kind.enum, ['implementation', 'execution', 'planning', 'judgment', 'selection', 'extraction'])
      assert.deepEqual(schema.parameters.properties.task_complexity.enum, ['simple', 'standard', 'complex'])
      for (const field of ['provider', 'model', 'reasoning_effort']) assert.equal(schema.parameters.properties[field], undefined)
      if (calls[0] === 3) {
        assert.deepEqual(calls, [3, 1, 1])
        assert.equal(delegated, 2)
        const notices = request.messages.filter(message => message.source?.kind === 'subagent-settled')
        assert.equal(notices.length, 2)
      }
    } else assert.deepEqual(request.tools.map(tool => tool.name).sort(), ['list_subagent_models', 'subagent'])
    yield* next()
  })
}
