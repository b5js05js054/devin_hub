import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import LocalJobs from '@deepseek-ai/dsh-jobs-local'
import { createUserMessage, ToolCallId, type GenerateOptions } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as JobTools from '@deepseek-ai/dsh-tool-jobs'
import { afterEach, expect, it, vi } from 'vitest'
import { MockAdapter, textResponse, toolCallResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { mountRuntime } from '../../../packages/ptc-runtime/ptc-runtime-node/tests/setup.ts'
import { mountExpertIdentityFixture } from './expert-identity-fixture.ts'

// Each case boots a profile and starts real Node subprocesses.
vi.setConfig({ testTimeout: 30_000 })

const pluginPath = '../bundled-plugins/bailan-expert-orchestrator/lib/index.js'
const { default: expertPlugin } = await import(pluginPath)
const dispatcherPath = '../bundled-plugins/bailan-expert-orchestrator/lib/summon-job.js'
const { createSummonDispatcher } = await import(dispatcherPath)

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  try { for (const cleanup of cleanups.splice(0).reverse()) await cleanup() } finally { vi.unstubAllEnvs() }
})

async function setup(
  mode: 'native' | 'ptc' = 'ptc',
  parentScript?: ConstructorParameters<typeof MockAdapter>[0],
  prepareHome?: (root: string) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), 'summon-lifetime-'))
  const ctx = new Context()
  const release = Promise.withResolvers<void>()
  cleanups.push(async () => {
    release.resolve()
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true, maxRetries: 3 })
  })
  await prepareHome?.(root)
  vi.stubEnv('DSH_HOME', root)
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  ctx.loader.builtins.desktopExperts = expertPlugin
  const configFile = join(root, 'cordis.yml')
  await writeFile(configFile, '- name: cordis:desktopExperts\n  config:\n    autoClaim: false\n')
  await mountAgentLoopTestDependencies(ctx, { tools: { mode }, workingDirectory: true })
  await mountExpertIdentityFixture(ctx, join(root, 'identity'))
  await mountRuntime(ctx)
  await ctx.plugin(Persistence, { root: join(root, 'sessions') })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(Subagents)
  await ctx.plugin(LocalJobs)
  await ctx.plugin(JobTools, { completionDelivery: parentScript ? 'wakeup' : 'quiet' })
  const capabilities = { depthLimit: true, persona: true, toolFilter: true, agentOptions: true, agentPreset: false, outputSchema: false }
  ctx.subagents.registerProvider({ name: 'spawn', capabilities, inheritsParentContext: false, prepareContinuable: async () => ({}) })
  const model = new MockAdapter(parentScript ?? [textResponse('review finished')])
  ctx.llm.registerAdapter(['mock'], model)
  const parent = await ctx.agentLoop.create(SessionId('parent'), { provider: 'mock', model: 'mock' })
  await ctx.workingDirectory.set(parent, root)
  const ends: string[] = []
  const started = Promise.withResolvers<void>()
  ctx.on('agent/pre-step', async ({ agent, signal }, next) => {
    if (agent === parent) return parentScript ? next() : { kind: 'reject' }
    started.resolve()
    const stopped = Promise.withResolvers<void>()
    const onAbort = () => stopped.resolve()
    signal.addEventListener('abort', onAbort, { once: true })
    try { await Promise.race([release.promise, stopped.promise]) } finally { signal.removeEventListener('abort', onAbort) }
    return next()
  })
  ctx.on('subagent/end', info => { ends.push(info.stopReason) })
  const ready = Promise.withResolvers<void>()
  const off = ctx.on('tools/change', () => {
    if (ctx.tools.get('summon_experts', parent)) ready.resolve()
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configFile).href } })
  await ctx.loader.await()
  await ready.promise
  off()
  const call = (code: string, timeoutMs = 10_000) => ctx.tools.execute({
    name: 'run_code', agent: parent, callId: ToolCallId('outer'), signal: new AbortController().signal,
    arguments: { description: 'Dispatch an expert', code, timeoutMs },
  })
  return { ctx, parent, model, call, release, started, ends }
}

/** Observe a completed parent step after the driver has had a chance to close the turn. */
function afterStep({ ctx, parent }: Pick<Awaited<ReturnType<typeof setup>>, 'ctx' | 'parent'>, step: number) {
  return new Promise<void>((resolve) => {
    const off = ctx.on('session/event', (session, event) => {
      if (session === parent.session && event.type === 'step/end' && event.data.turn === 1 && event.data.step === step) {
        off()
        setImmediate(resolve)
      }
    })
  })
}

const task = { expert: 'generalist', task: 'Review the change', readOnly: true }
const single = 'await tools.summon_expert(' + JSON.stringify(task) + ')'
const batch = 'await tools.summon_experts(' + JSON.stringify({ experts: [task, { ...task, expert: 'Missing' }] }) + ')'

it('refreshes the waiting guidance in an existing desktop preset', async () => {
  let preset = ''
  await setup('ptc', undefined, async (root) => {
    preset = join(root, '.agent-presets', 'expert-orchestrator')
    const skill = join(preset, 'skills', 'expert-orchestration')
    await mkdir(skill, { recursive: true })
    await writeFile(join(preset, '.deployed-version'), '2.9.8+bailan3')
    await writeFile(join(skill, 'SKILL.md'), '只有剩余工作都依赖未返回的结果时，才结束当前回合等待完成通知。')
    await writeFile(join(skill, 'lessons.md'), 'Keep this local lesson.')
  })
  const skill = join(preset, 'skills', 'expert-orchestration')
  expect(await readFile(join(skill, 'SKILL.md'), 'utf8')).toContain('保留当前回合')
  expect(await readFile(join(skill, 'lessons.md'), 'utf8')).toBe('Keep this local lesson.')
})

it('delivers the expert answer after the dispatching program times out', async () => {
  const { ctx, parent, call, release, ends } = await setup()
  const result = await call(single + '; await new Promise(() => {})', 3000)
  expect(result.content).toEqual([expect.objectContaining({ text: expect.stringContaining('execution deadline reached') })])
  const jobs = ctx.jobs.list(parent.id)
  expect(jobs).toHaveLength(1)
  const [job] = jobs
  expect(job!.status).toBe('running')
  expect(ends).toEqual([])
  release.resolve()
  await vi.waitFor(() => expect(ctx.jobs.list(parent.id)[0]?.status).toBe('completed'))
  expect(ends).toEqual(['completed'])
  expect(parent.inbox.nextStep.filter(m => m.source.kind === 'tool-jobs')).toHaveLength(1)
  const collected = await call('return await tools.job_output({ job_id: ' + JSON.stringify(job!.id) + ' })')
  expect(collected.value).toMatchObject({ result: { job: { status: 'completed' }, text: expect.any(String) } })
  expect(JSON.parse((collected.value as { result: { text: string } }).result.text)).toMatchObject({ expert: 'generalist', answer: 'review finished',
    delivery: { truncated: false },
  })
})

it('returns a team job and preserves both its answer and its per-expert error', async () => {
  const { ctx, parent, call, release } = await setup()
  const result = await call('return ' + batch)
  expect(result.isError, JSON.stringify(result.content)).toBe(false)
  const [job] = ctx.jobs.list(parent.id)
  expect(result.value).toMatchObject({ result: { kind: 'background', jobId: job!.id } })
  release.resolve()
  expect((await ctx.jobs.wait(job!.id, 3000, parent.id)).status).toBe('completed')
  const collected = await call('return await tools.job_output({ job_id: ' + JSON.stringify(job!.id) + ' })')
  expect(collected.value).toMatchObject({ result: { job: { status: 'completed' }, text: expect.any(String) } })
  expect(JSON.parse((collected.value as { result: { text: string } }).result.text)).toMatchObject({ results: [
    { expert: 'generalist', ok: true, answer: 'review finished' },
    { expert: 'Missing', ok: false, error: '专家不存在：Missing；可先调用 list_experts 浏览花名册（惯用名见 roster-aliases.json）' },
  ], delivery: { truncated: false } })
})

it.each([true, false])('stops a running expert when the owner kills its job (resume %s)', async resume => {
  if (!resume) vi.stubEnv('DSH_EXPERT_RESUME', '0')
  const { ctx, parent, started, call, ends } = await setup()
  const diagnostic = 'Checkout retained by the Host after cancellation.'
  ctx.on('subagent/result', async (_info, next) => ({ ...await next(), diagnostic }))
  const result = await call('return ' + single)
  expect(result.isError, JSON.stringify(result.content)).toBe(false)
  const [job] = ctx.jobs.list(parent.id)
  await started.promise
  const killed = await call('return await tools.job_kill({ job_id: ' + JSON.stringify(job!.id) + ' })')
  expect(killed.value).toMatchObject({ result: { outcome: 'cancellation-requested' } })
  expect((await ctx.jobs.wait(job!.id, 3000, parent.id)).status).toBe('killed')
  await vi.waitFor(() => expect(ends).toEqual(['aborted']))
  const collected = await call('return await tools.job_output({ job_id: ' + JSON.stringify(job!.id) + ' })')
  expect(collected.value).toHaveProperty('result.job.status', 'killed')
  expect(collected.value).toHaveProperty('result.text', expect.any(String))
  expect(JSON.parse((collected.value as { result: { text: string } }).result.text)).toMatchObject({
    expert: 'generalist', ok: false, diagnostic, delivery: { truncated: false },
  })
})

it('runs an independent check in the dispatching turn and collects the expert when it finishes', async () => {
  let jobId = ''
  const { ctx, parent, model, release, started } = await setup('ptc', [
    toolCallResponse('delegate', 'run_code', { description: 'Ask for the design', code: 'return ' + single }),
    toolCallResponse('check', 'run_code', { description: 'Check existing contrast ratios', code: 'return [4.49, 4.72].filter(ratio => ratio < 4.5)' }),
    textResponse('The remaining check needs the design.'),
    textResponse('Design ready.'),
    () => toolCallResponse('collect', 'run_code', { description: 'Read the design', code: 'return await tools.job_output({ job_id: ' + JSON.stringify(jobId) + ' })' }),
    textResponse('Review complete.'),
  ])
  const checked = afterStep({ ctx, parent }, 3)
  parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Delegate the design and check the existing contrast ratios.' }], source: { kind: 'user' } }))
  await started.promise
  await checked
  expect(model.requests).toHaveLength(3)
  expect(parent.status).toBe('running')
  const [job] = ctx.jobs.list(parent.id)
  expect(job?.status).toBe('running')
  jobId = job!.id
  const events = parent.session.snapshotEvents()
  expect(events.filter(event => event.type === 'turn/start')).toHaveLength(1)
  const result = events.find(event => event.type === 'tool/result' && event.data.message.source.callId === ToolCallId('check'))
  expect(result?.data).toMatchObject({ message: { isError: false, content: [expect.objectContaining({ text: expect.stringContaining('4.49') })] } })
  expect(events.some(event => event.type === 'turn/end')).toBe(false)
  release.resolve()
  await parent.whenIdle()
  expect(parent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
  expect(model.requests[4]!.messages.filter(message => message.source?.kind === 'tool-jobs')).toHaveLength(1)
  expect(model.requests.at(-1)?.messages).toContainEqual(expect.objectContaining({
    role: 'tool', content: [expect.objectContaining({ text: expect.stringContaining('Design ready.') })],
  }))
  const instructions = model.requests[1]!.messages.filter(message => message.role === 'system')
    .flatMap(message => message.content.flatMap(block => block.type === 'text' ? [block.text] : [])).join('\n')
  expect(instructions).toContain('派工后在当前回合继续做可独立完成的工作')
  expect(instructions).toContain('保留当前回合')
})

it('handles steering during an expert wait and collects the result in the original turn', async () => {
  const { ctx, parent, release, model } = await setup('ptc', [
    toolCallResponse('delegate', 'run_code', { description: 'Ask the reviewer', code: 'return ' + single }),
    textResponse('The review is running.'),
    textResponse('I will use the new constraint.'),
    textResponse('review finished'),
    toolCallResponse('collect', 'run_code', { description: 'Read the review', code: 'const [job] = await tools.job_list({}); return await tools.job_output({ job_id: job.id })' }),
    textResponse('The review is ready.'),
  ])
  const waiting = afterStep({ ctx, parent }, 2)
  parent.followup(createUserMessage({ content: [{ type: 'text', text: 'delegate the review' }], source: { kind: 'user' } }))
  await waiting
  expect(parent.status).toBe('running')
  const steered = afterStep({ ctx, parent }, 3)
  parent.steer(createUserMessage({ content: [{ type: 'text', text: 'Use this extra constraint.' }], source: { kind: 'user' } }))
  await steered
  expect(model.requests[2]?.messages.at(-1)?.content).toEqual([{ type: 'text', text: 'Use this extra constraint.' }])
  expect(ctx.jobs.list(parent.id)[0]?.status).toBe('running')
  release.resolve()
  await parent.whenIdle()
  expect(parent.session.snapshotEvents().filter(event => event.type === 'turn/end')).toHaveLength(1)
  const results = parent.session.snapshotEvents().filter(event => event.type === 'tool/result')
  const answer = results.find(event => event.data.message.source.callId === ToolCallId('collect'))
  expect(answer?.data.message.content).toEqual([expect.objectContaining({ text: expect.stringContaining('review finished') })])
})

it('delivers a job settling at the final step boundary without another user message', async () => {
  const { ctx, parent, model } = await setup('ptc', [
    textResponse('The expert is working.'),
    toolCallResponse('collect', 'run_code', { description: 'Read the expert answer', code: 'const [job] = await tools.job_list({}); return await tools.job_output({ job_id: job.id })' }),
    textResponse('The work is ready.'),
  ])
  const answer = Promise.withResolvers<{ expert: string; answer: string }>()
  const dispatch = createSummonDispatcher(ctx)
  const receipt = await dispatch({
    agent: parent, parent: 'run_code', callId: ToolCallId('nested'), rootCallId: ToolCallId('dispatch'),
    signal: new AbortController().signal,
  }, 'expert:reviewer', () => answer.promise)
  ctx.on('session/event', (session, event) => {
    if (session === parent.session && event.type === 'step/end' && event.data.turn === 1 && event.data.step === 1) {
      answer.resolve({ expert: 'reviewer', answer: 'The complete review from the closing step.' })
    }
  })
  parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Check the running expert.' }], source: { kind: 'user' } }))
  await parent.whenIdle()
  expect(ctx.jobs.list(parent.id)).toMatchObject([{ id: receipt.jobId, status: 'completed' }])
  expect(model.requests).toHaveLength(3)
  expect(model.requests[1]!.messages.filter(message => message.source?.kind === 'tool-jobs')).toHaveLength(1)
  expect(model.requests[2]!.messages).toContainEqual(expect.objectContaining({
    role: 'tool',
    content: [expect.objectContaining({ text: expect.stringContaining('The complete review from the closing step.') })],
  }))
  expect(parent.inbox.nextStep).toHaveLength(0)
  expect(parent.inbox.nextTurn).toHaveLength(0)
})

it.each([false, true])('keeps queued follow-ups behind two expert jobs (first result already awaited: %s)', async (firstAwaited) => {
  const { ctx, parent, model } = await setup('ptc', [
    textResponse('Waiting for both experts.'),
    ...(firstAwaited ? [] : [textResponse('The other expert is still working.')]),
    textResponse('All expert results received.'), textResponse('Queued question answered.'),
  ])
  const first = Promise.withResolvers<string>()
  const second = Promise.withResolvers<string>()
  const dispatch = createSummonDispatcher(ctx)
  ctx.on('session/event', (session, event) => {
    if (session !== parent.session || event.type !== 'step/start' || event.data.turn !== 1 || event.data.step !== 1) return
    for (const [label, pending] of [['design', first], ['review', second]] as const) {
      dispatch({ agent: parent, parent: 'run_code', callId: ToolCallId(label), rootCallId: ToolCallId('batch'),
        signal: new AbortController().signal }, label, () => pending.promise)
    }
  })
  const waiting = afterStep({ ctx, parent }, 1)
  parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Start two independent experts.' }], source: { kind: 'user' } }))
  try {
    await waiting
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'A question for the next turn.' }], source: { kind: 'user' } }))
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(model.requests).toHaveLength(1)
    const [job] = ctx.jobs.list(parent.id)
    const reported = firstAwaited ? ctx.jobs.wait(job!.id, 5_000, parent.id) : afterStep({ ctx, parent }, 2)
    first.resolve('Design ready.')
    await reported
    await new Promise<void>(resolve => setImmediate(resolve))
    expect(parent.session.snapshotEvents().filter(event => event.type === 'turn/end')).toHaveLength(0)
    expect(model.requests).toHaveLength(firstAwaited ? 1 : 2)
    second.resolve('Review ready.')
    await parent.whenIdle()
    expect(parent.session.snapshotEvents().filter(event => event.type === 'turn/end')).toHaveLength(2)
    expect(model.requests.at(-1)?.messages.at(-1)?.content).toEqual([{ type: 'text', text: 'A question for the next turn.' }])
  } finally {
    first.resolve('Design ready.')
    second.resolve('Review ready.')
    await parent.whenIdle()
  }
})

it.each(['streaming', 'waiting'] as const)('cancels the expert when the user stops a %s parent', async (stage) => {
  const { ctx, parent, started, ends } = await setup('ptc', [
    toolCallResponse('delegate', 'run_code', { description: 'Ask the reviewer', code: 'return ' + single }),
    stage === 'streaming' ? 'hang' : textResponse('Waiting for the review.'),
  ])
  const ready = stage === 'waiting' ? afterStep({ ctx, parent }, 2) : started.promise
  parent.followup(createUserMessage({ content: [{ type: 'text', text: 'delegate the review' }], source: { kind: 'user' } }))
  await ready
  expect(parent.status).toBe('running')
  parent.cancel({ kind: 'user' })
  await vi.waitFor(() => expect(ctx.jobs.list(parent.id)[0]?.status).toBe('killed'))
  expect(ends).toEqual(['aborted'])
  await parent.whenIdle()
  expect(parent.session.snapshotEvents().filter(event => event.type === 'turn/start')).toHaveLength(1)
  expect(parent.session.snapshotEvents().filter(event => event.type === 'turn/end').map(event => event.data.reason.kind)).toEqual(['aborted'])
  expect(parent.inbox.nextStep).toHaveLength(0)
})

it('shows each native batch answer and failure in the next model request', async () => {
  const reviewer = { ...task, expert: 'code-reviewer', task: 'Check the types.' }
  const answer = (request: GenerateOptions) => {
    const checkTypes = request.messages.some(message => message.role === 'user'
      && message.content.some(block => block.type === 'text' && block.text.includes(reviewer.task)))
    return textResponse(checkTypes ? 'Types checked.' : 'review line one\nreview line two')
  }
  const { parent, release, model } = await setup('native', [
    toolCallResponse('batch', 'summon_experts', { experts: [task, { ...task, expert: 'Missing' }, reviewer] }),
    answer, answer, textResponse('The team has reported.'),
  ])
  release.resolve()
  parent.followup(createUserMessage({ content: [{ type: 'text', text: 'Get the reviews' }], source: { kind: 'user' } }))
  await parent.whenIdle()
  const result = model.requests.at(-1)?.messages.find(message => message.role === 'tool' && message.source.callId === ToolCallId('batch'))
  expect(result?.content).toEqual([{ type: 'text', text: expect.any(String) }])
  const rendered = result!.content[0]!
  if (rendered.type !== 'text') throw new Error('Expected the expert JSON result as text')
  expect(JSON.parse(rendered.text)).toMatchObject({ results: [
    { expert: 'generalist', ok: true, answer: 'review line one\nreview line two' },
    { expert: 'Missing', ok: false, error: '专家不存在：Missing；可先调用 list_experts 浏览花名册（惯用名见 roster-aliases.json）' },
    { expert: 'code-reviewer', ok: true, answer: 'Types checked.' },
  ], delivery: { truncated: false } })
})

it('preserves the answer returned by a direct summon', async () => {
  const { ctx, parent, release } = await setup('native')
  release.resolve()
  const result = await ctx.tools.execute({
    name: 'summon_expert', agent: parent, arguments: task, callId: ToolCallId('native'), signal: new AbortController().signal,
  })
  expect(result.value).toMatchObject({ expert: 'generalist', answer: 'review finished', delivery: { truncated: false } })
  expect(result.content).toEqual([{ type: 'text', text: JSON.stringify(result.value) }])
  expect(ctx.jobs.list(parent.id)).toEqual([])
})
