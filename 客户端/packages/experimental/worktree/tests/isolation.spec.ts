/** Real Git and local Agent lifecycles; only model streaming is controlled. */
import { access, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { LlmAdapter, ToolCallId } from '@deepseek-ai/dsh-llm'
import { JobId } from '@deepseek-ai/dsh-jobs'
import type { GenerateOptions, LlmResolvedModelInfo, StreamChunk } from '@deepseek-ai/dsh-llm'
import { appendPluginRecord, pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import * as JsonlSessionPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import LocalSpillStore from '@deepseek-ai/dsh-spill-local'
import SessionQueryEngine from '@deepseek-ai/dsh-session-query'
import SubagentRuntime from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import * as Fork from '@deepseek-ai/dsh-subagent-fork-in-process'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { setSandboxMode } from '@deepseek-ai/dsh-sandbox-policy'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import SandboxPolicyService from '@deepseek-ai/dsh-sandbox-policy'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WorktreeService from '../src/index.ts'
import type { IsolationRecord } from '../src/isolation-state.ts'
import { saveReview, type ReviewChanges } from '../src/review.ts'
import { filterCommand, git, repository, UnusedSandbox } from './harness.ts'

class ControlledModel extends LlmAdapter {
  readonly entered = Promise.withResolvers<void>()
  readonly release = Promise.withResolvers<void>()
  calls = 0

  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.calls++
    this.entered.resolve()
    await new Promise<void>((resolve, reject) => {
      const abort = () => { reject(options.signal?.reason) }
      if (options.signal?.aborted) { abort(); return }
      options.signal?.addEventListener('abort', abort, { once: true })
      void this.release.promise.then(() => {
        options.signal?.removeEventListener('abort', abort)
        resolve()
      })
    })
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'child result' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'child result' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Uses the engine's point reads for cold resume. A full-text search is unexpected here. */
class WorktreeSessionQuery extends SessionQueryEngine {
  override searchSessions(): Promise<never> {
    return Promise.reject(new Error('unexpected session search in worktree test'))
  }

  override searchEvents(): Promise<never> {
    return Promise.reject(new Error('unexpected event search in worktree test'))
  }
}

const contexts: Context[] = []
const roots: string[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
  vi.restoreAllMocks()
})

async function setup(providers = ['isolated', 'isolated-fork'], maxOutputBytes?: number) {
  const root = await repository()
  roots.push(root)
  const ctx = new Context()
  contexts.push(ctx)
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(LocalSubprocessRuntime)
  await ctx.plugin(UnusedSandbox)
  await ctx.plugin(SandboxPolicyService, { mode: 'danger-full-access', workspaceRoot: root })
  await ctx.plugin(JsonlSessionPersistence, { root: join(root, '.sessions') })
  await ctx.plugin(WorktreeSessionQuery)
  await ctx.plugin(SubagentRuntime)
  await ctx.plugin(Spawn, { providerName: 'isolated' })
  await ctx.plugin(Spawn, { providerName: 'shared' })
  await ctx.plugin(Fork, { providerName: 'isolated-fork' })
  const isolationFiber = await ctx.plugin(WorktreeService, { subagentProviders: providers, nodeCommand: process.execPath,
    ...(maxOutputBytes === undefined ? {} : { maxOutputBytes }),
  })
  const model = new ControlledModel()
  ctx.llm.registerAdapter(['worktree-fixture'], model)
  const parentHandle = await ctx.agents.create({
    sessionId: SessionId('parent'), meta: { cwd: root },
    agentOptions: { provider: 'worktree-fixture', model: 'fixture' },
  })
  const parent = parentHandle.agent
  const start = async (provider = 'isolated', delivery: 'caller' | 'parent' = 'caller') => {
    const activation = await ctx.subagents.startActivation({
      provider, label: 'isolated task',
      request: { parent, prompt: [{ type: 'text', text: 'perform isolated work' }] },
      signal: new AbortController().signal, delivery,
    })
    const child = ctx.agents.get(activation.childId)
    if (child === undefined) throw new Error('local child was not published')
    await model.entered.promise
    return { activation, child, path: ctx.workingDirectory.get(child.session) }
  }
  return { ctx, root, parent, model, start, isolationFiber }
}

function isolationRecords(agent: Agent) {
  return agent.session.snapshotEvents().flatMap(event => {
    const record = pluginRecordOf(event)
    return record?.type === 'plugin:worktree/isolation' ? [record] : []
  })
}

// Each case owns dozens of real Git/Node processes; Windows workers share host load.
describe('explicit subagent worktree isolation', { timeout: 180_000 }, () => {
  it('keeps the parent cwd and dirty index while the child starts from the committed baseline', async () => {
    const { ctx, root, parent, model, start } = await setup()
    await writeFile(join(root, 'tracked.txt'), 'staged parent\n')
    await git(root, 'add', 'tracked.txt')
    await writeFile(join(root, 'tracked.txt'), 'dirty parent\n')
    await writeFile(join(root, 'private.txt'), 'parent only\n')
    const { activation, child, path } = await start()
    try {
      expect(path).not.toBe(root)
      expect(ctx.workingDirectory.get(parent.session)).toBe(root)
      expect(await readFile(join(path, 'tracked.txt'), 'utf8')).toBe('initial\n')
      await expect(access(join(path, 'private.txt'))).rejects.toThrow()
      expect(await git(root, 'show', ':tracked.txt')).toBe('staged parent')
      expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('dirty parent\n')
      const parentPolicy = ctx.sandboxPolicy.resolve({ session: parent.session })
      expect(ctx.sandboxPolicy.resolve({ session: child.session })).toMatchObject({ mode: parentPolicy.mode, workspaceRoot: parentPolicy.workspaceRoot })
      expect(isolationRecords(child)[0]?.data).toMatchObject({ status: 'active', path })
    } finally {
      model.release.resolve()
      await activation.result
    }
  })

  it('removes only a clean unchanged checkout and its own branch after child quiescence', async () => {
    const { root, model, start } = await setup()
    const { activation, child, path } = await start()
    const branch = await git(path, 'symbolic-ref', '--short', 'HEAD')
    model.release.resolve()
    const result = await activation.result
    expect(path).not.toBe(root)
    await expect(access(path)).rejects.toThrow()
    expect(await git(root, 'branch', '--list', branch)).toBe('')
    expect(result.output).toEqual([{ type: 'text', text: 'child result' }])
    expect(result.diagnostic).toContain('removed')
    expect(result.diagnostic).toContain(path)
    expect(isolationRecords(child).at(-1)?.data).toMatchObject({ status: 'removed', reason: 'empty' })
  })

  it.each(['tracked', 'untracked', 'ignored', 'committed'] as const)('retains %s work and returns its path and branch', async (work) => {
    const { root, model, start } = await setup()
    if (work === 'ignored') {
      await writeFile(join(root, '.gitignore'), 'ignored.txt\n')
      await git(root, 'add', '.gitignore')
      await git(root, 'commit', '-m', 'ignore fixture')
    }
    const parentHead = await git(root, 'rev-parse', 'HEAD')
    const { activation, child, path } = await start()
    expect(path).not.toBe(root)
    const branch = await git(path, 'symbolic-ref', '--short', 'HEAD')
    if (work === 'untracked') await writeFile(join(path, 'new.txt'), 'child work\n')
    else if (work === 'ignored') {
      await writeFile(join(path, 'ignored.txt'), 'retained ignored work\n')
      expect(await git(path, 'status', '--porcelain', '--ignored')).toBe('!! ignored.txt')
    } else {
      await writeFile(join(path, 'tracked.txt'), 'child work\n')
      if (work === 'committed') await git(path, 'commit', '-am', 'child commit')
    }
    model.release.resolve()
    const result = await activation.result
    expect(await git(path, 'symbolic-ref', '--short', 'HEAD')).toBe(branch)
    expect(result.diagnostic).toContain('retained')
    expect(result.diagnostic).toContain(path)
    expect(result.diagnostic).toContain(branch)
    expect(isolationRecords(child).at(-1)?.data).toMatchObject({ status: 'retained', path, branch })
    if (work === 'ignored') expect(await readFile(join(path, 'ignored.txt'), 'utf8')).toBe('retained ignored work\n')
    expect(await git(root, 'rev-parse', 'HEAD')).toBe(parentHead)
    expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('initial\n')
  })

  it('retains two independent edits to the same file when one child is cancelled', async () => {
    const { ctx, root, model, start } = await setup()
    const settled = vi.fn()
    ctx.on('subagent/end', settled)
    const parentHead = await git(root, 'rev-parse', 'HEAD')
    const [first, second] = await Promise.all([start(), start()])
    try {
      expect(first.path).not.toBe(second.path)
      const [firstBranch, secondBranch] = await Promise.all([first, second].map(child => git(child.path, 'branch', '--show-current')))
      expect(firstBranch).not.toBe(secondBranch)
      await Promise.all([
        writeFile(join(first.path, 'tracked.txt'), 'first edit\n'),
        writeFile(join(second.path, 'tracked.txt'), 'second edit\n'),
      ])
      await second.activation.dispose()
      model.release.resolve()
      const [completed, cancelled] = await Promise.all([first.activation.result, second.activation.result])
      expect(completed.stopReason).toBe('completed')
      expect(cancelled.stopReason).toBe('aborted')
      for (const [child, edit, branch, result] of [
        [first, 'first edit', firstBranch, completed], [second, 'second edit', secondBranch, cancelled],
      ] as const) {
        expect(result.diagnostic).toContain(child.path)
        expect(result.diagnostic).toContain(branch)
        expect(await git(child.path, 'diff', '--', 'tracked.txt')).toContain('+' + edit)
        expect(settled).toHaveBeenCalledWith(expect.objectContaining({
          id: child.activation.childId, diagnostic: result.diagnostic,
        }))
      }
      expect(await git(root, 'rev-parse', 'HEAD')).toBe(parentHead)
      expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('initial\n')
    } finally {
      model.release.resolve()
    }
  })

  it('delivers committed, staged and deleted changes after cancellation without exposing other untracked or ignored files', async () => {
    const { ctx, root, start } = await setup()
    await ctx.plugin(LocalSpillStore, { root: join(root, '.spill'), cleanupPeriodDays: 0 })
    await writeFile(join(root, '.gitignore'), 'ignored.txt\n')
    await writeFile(join(root, 'delete.txt'), 'remove this line\n')
    await writeFile(join(root, 'image.bin'), Buffer.from([0, 1, 2]))
    await git(root, 'add', '--', '.gitignore', 'delete.txt', 'image.bin')
    await git(root, 'commit', '-m', 'review fixtures')
    const { activation, path } = await start()
    await writeFile(join(path, 'tracked.txt'), 'committed line\n')
    await git(path, 'commit', '-am', 'own change')
    await writeFile(join(path, 'new.txt'), 'staged line\n')
    await git(path, 'add', '--', 'new.txt')
    await git(path, 'rm', '--', 'delete.txt')
    await writeFile(join(path, 'index-only.txt'), 'present only in the index\n')
    await git(path, 'add', '--', 'index-only.txt')
    await rm(join(path, 'index-only.txt'))
    await writeFile(join(path, 'image.bin'), Buffer.from([0, 3, 4]))
    await writeFile(join(path, 'unrelated.txt'), 'private untracked content\n')
    await writeFile(join(path, 'ignored.txt'), 'private ignored content\n')
    await activation.dispose()
    const result = await activation.result
    const reference = /^Worktree review: (.+)$/mu.exec(result.diagnostic ?? '')
    expect(reference).not.toBeNull()
    const { locator, bytes } = JSON.parse(reference![1]!) as { locator: string; bytes: number }
    const artifact = await readFile(locator, 'utf8')
    const report = JSON.parse(artifact) as { changes: { files: { path: string; kind: string; patch?: string; basis?: string }[] } }
    expect(Buffer.byteLength(artifact)).toBe(bytes)
    expect(report).toMatchObject({ stopReason: 'aborted', owner: activation.childId, checkout: { path, status: 'retained' },
      changes: { status: 'partial', unpreviewedUntracked: 1 }, tests: { status: 'none-recorded', runs: [] } })
    expect(report.changes.files).toHaveLength(5)
    for (const [name, kind, line] of [
      ['tracked.txt', 'modified', '+committed line'], ['new.txt', 'added', '+staged line'],
      ['delete.txt', 'deleted', '-remove this line'], ['index-only.txt', 'added', '+present only in the index'],
    ]) {
      const file = report.changes.files.find(entry => entry.path === name)
      expect(file?.kind).toBe(kind)
      expect(file?.patch).toContain(line)
      if (name === 'index-only.txt') expect(file?.basis).toBe('index')
    }
    expect(report.changes.files.find(entry => entry.path === 'image.bin')).toEqual({ path: 'image.bin', kind: 'modified', omitted: 'binary' })
    expect(artifact).not.toMatch(/unrelated\.txt|ignored\.txt|private untracked|private ignored/u)
    expect(await readFile(join(path, 'unrelated.txt'), 'utf8')).toBe('private untracked content\n')
    expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('initial\n')
  })

  it('excludes inherited jobs, foreign owners, shell output and failed writes from the child review', async () => {
    const { ctx, parent, root, model, start } = await setup()
    await ctx.plugin(LocalSpillStore, { root: join(root, '.spill'), cleanupPeriodDays: 0 })
    const toolCall = { callId: ToolCallId('shell'), rootCallId: ToolCallId('shell') }
    const event = { kind: 'pwsh', owner: parent.id, startedAt: 0, toolCall, jobId: JobId('ancestor'), label: 'node --test parent.test.js' }
    parent.session.append('job/registered', event)
    const { activation, child, path } = await start('isolated-fork')
    child.session.append('job/registered', { ...event, jobId: JobId('foreign') })
    const own = { ...event, owner: child.id, label: 'vitest run child.spec.ts' }
    child.session.append('job/registered', { ...own, jobId: JobId('pending') })
    child.session.append('job/settled', { ...own, jobId: JobId('killed'), finishedAt: 1, cause: 'kill', producerReported: true,
      status: 'killed', detail: 'private kill detail' })
    child.session.append('job/settled', { ...own, jobId: JobId('denied'), finishedAt: 2, cause: 'producer', producerReported: true,
      status: 'completed', detail: 'exit code: 1; [sandbox: file access denied]' })
    child.session.append('job/registered', { ...own, jobId: JobId('compound'), label: 'npm test; echo PRIVATE_VALUE' })
    const nested = { name: 'write', content: [], arguments: {}, rootCallId: ToolCallId('root'), parentCallId: ToolCallId('root') }
    for (const [name, isError] of [['nested.txt', false], ['failed.txt', true]] as const) {
      await writeFile(join(path, name), name + '\n')
      child.session.append('tool/ptc-dispatch', { ...nested, subCallId: ToolCallId(name), isError, meta: { path: join(path, name) } })
    }
    model.release.resolve()
    const diagnostic = (await activation.result).diagnostic!
    const reference = /^Worktree review: (.+)$/mu.exec(diagnostic)
    const { locator } = JSON.parse(reference![1]!) as { locator: string }
    const content = await readFile(locator, 'utf8')
    expect(JSON.parse(content)).toMatchObject({ tests: { status: 'recorded', runs: [
      { jobId: 'pending', status: 'unconfirmed' }, { jobId: 'killed', status: 'cancelled' }, { jobId: 'denied', status: 'unconfirmed' },
    ] }, changes: { unpreviewedUntracked: 1, files: [{ path: 'nested.txt', kind: 'untracked' }] } })
    expect(content).not.toMatch(/parent\.test|PRIVATE_VALUE|private kill detail|sandbox:|failed\.txt/u)
  })

  it('reads only the allocated checkout when shared Git configuration names the parent directory', async () => {
    const { ctx, root, model, start } = await setup()
    await ctx.plugin(LocalSpillStore, { root: join(root, '.spill'), cleanupPeriodDays: 0 })
    const { activation, path } = await start()
    await writeFile(join(root, 'tracked.txt'), 'private parent work\n')
    await writeFile(join(path, 'tracked.txt'), 'child work\n')
    await git(path, 'config', 'core.worktree', root)
    model.release.resolve()
    const result = await activation.result
    const reference = /^Worktree review: (.+)$/mu.exec(result.diagnostic ?? '')
    const { locator } = JSON.parse(reference![1]!) as { locator: string }
    const artifact = await readFile(locator, 'utf8')
    expect(artifact).toContain('+child work')
    expect(artifact).not.toContain('private parent work')
    expect(await readFile(join(path, 'tracked.txt'), 'utf8')).toBe('child work\n')
  })

  it('omits oversized multibyte patches within the complete JSON budget and leaves the original file readable', async () => {
    const { ctx, root, model, start } = await setup(undefined, 1024)
    await ctx.plugin(LocalSpillStore, { root: join(root, '.spill'), cleanupPeriodDays: 0 })
    const { activation, child, path } = await start()
    const text = '测'.repeat(320) + '\n'
    await writeFile(join(path, 'tracked.txt'), text)
    model.release.resolve()
    const result = await activation.result
    const reference = /^Worktree review: (.+)$/mu.exec(result.diagnostic!)
    const { locator, bytes } = JSON.parse(reference![1]!) as { locator: string; bytes: number }
    const content = await readFile(locator, 'utf8')
    expect(Buffer.byteLength(content)).toBe(bytes)
    expect(bytes).toBeLessThanOrEqual(1024)
    expect(JSON.parse(content)).toMatchObject({ changes: { status: 'partial', files: [
      { path: 'tracked.txt', kind: 'modified', omitted: 'size-limit' },
    ] } })
    expect(content).not.toContain('测')
    expect(await readFile(join(path, 'tracked.txt'), 'utf8')).toBe(text)

    const record = ctx.sessionProjections.stateOf(child.session, 'worktreeIsolation')?.record
    if (!record) throw new Error('missing checkout record')
    const { changes } = JSON.parse(content) as { changes: ReviewChanges }
    const save = (limit: number) => saveReview(ctx.spillStore, record, result.stopReason, changes, [], 0, limit)
    const exact = /^Worktree review: (.+)$/mu.exec(await save(bytes))
    const exactRef = JSON.parse(exact![1]!) as { locator: string; bytes: number }
    expect(exactRef.bytes).toBe(bytes)
    expect(await readFile(exactRef.locator, 'utf8')).toBe(content)
    const saved = vi.spyOn(ctx.spillStore, 'saveText')
    expect(await save(1)).toBe('Worktree review unavailable: report metadata exceeds maxOutputBytes.')
    expect(saved).not.toHaveBeenCalled()
  })

  it('keeps the review locator readable inside a 4096-byte result diagnostic', async () => {
    const { ctx, root, model, start } = await setup()
    await ctx.plugin(LocalSpillStore, { root: join(root, '.spill'), cleanupPeriodDays: 0 })
    ctx.on('subagent/result', async (_info, next) => ({ ...await next(), diagnostic: '额外说明'.repeat(900) }))
    const { activation } = await start()
    model.release.resolve()
    const diagnostic = (await activation.result).diagnostic!
    expect(Buffer.byteLength(diagnostic)).toBeLessThanOrEqual(4096)
    const ref = /^Worktree review: (.+)$/mu.exec(diagnostic)
    expect(ref).not.toBeNull()
    const { locator } = JSON.parse(ref![1]!) as { locator: string }
    expect(JSON.parse(await readFile(locator, 'utf8'))).toMatchObject({ owner: activation.childId, checkout: { status: 'removed' } })
    expect(diagnostic).toContain('[diagnostic truncated]')
  })

  it('keeps the child result and retained location when private storage fails', async () => {
    const { ctx, root, model, start } = await setup()
    await ctx.plugin(LocalSpillStore, { root: join(root, '.spill'), cleanupPeriodDays: 0 })
    vi.spyOn(ctx.spillStore, 'saveText').mockRejectedValue(new Error('private storage provider details'))
    const { activation, path } = await start()
    await writeFile(join(path, 'tracked.txt'), 'still available\n')
    model.release.resolve()
    const result = await activation.result
    expect(result.stopReason).toBe('completed')
    expect(result.diagnostic).toContain(path)
    expect(result.diagnostic).toContain('private spill storage could not save the report')
    expect(result.diagnostic).not.toContain('provider details')
    expect(await readFile(join(path, 'tracked.txt'), 'utf8')).toBe('still available\n')
  })

  it('retains dirty work when cancellation interrupts the child', async () => {
    const { root, start } = await setup()
    const { activation, path } = await start()
    expect(path).not.toBe(root)
    await writeFile(join(path, 'tracked.txt'), 'cancelled work\n')
    await activation.dispose()
    const result = await activation.result
    expect(result.stopReason).toBe('aborted')
    expect(result.diagnostic).toContain(path)
    expect(await readFile(join(path, 'tracked.txt'), 'utf8')).toBe('cancelled work\n')
    expect(await readFile(join(root, 'tracked.txt'), 'utf8')).toBe('initial\n')
  })

  it.each(['rejected', 'unavailable'] as const)('reports %s lifecycle durability instead of a confirmed cleanup settlement', async (checkpoint) => {
    const { ctx, model, start } = await setup()
    const { activation, path } = await start()
    const flush = vi.spyOn(ctx.sessions, 'flush')
    if (checkpoint === 'rejected') flush.mockRejectedValue(new Error('fixture lifecycle checkpoint rejected'))
    else flush.mockResolvedValue(false)
    model.release.resolve()
    const result = await activation.result
    expect(result.diagnostic).toContain(path)
    expect(result.diagnostic).toContain('durability failed')
    expect(result.diagnostic).toContain('cold resume is not confirmed')
  })

  it('does not publish or run a child when branch checkout creation fails', async () => {
    const { ctx, parent, model } = await setup()
    const failures: string[] = []
    ctx.on('subagent/start', info => { failures.push(info.id) })
    const spawn = ctx.subprocess.spawn.bind(ctx.subprocess)
    vi.spyOn(ctx.subprocess, 'spawn').mockImplementation((spec) => {
      if (spec.argv.includes('reset')) throw new Error('fixture checkout refused')
      return spawn(spec)
    })
    await expect(ctx.subagents.startActivation({
      provider: 'isolated', label: 'failed checkout',
      request: { parent, prompt: [{ type: 'text', text: 'do not run' }] },
      signal: new AbortController().signal, delivery: 'caller',
    })).rejects.toThrow('fixture checkout refused')
    expect(failures).toEqual([])
    expect(model.calls).toBe(0)
    expect(ctx.agents.list()).toEqual([parent])
  })

  it('keeps unselected providers in the inherited directory and does not allocate worktrees', async () => {
    const { root, model, start } = await setup()
    const { activation, path } = await start('shared')
    expect(path).toBe(root)
    model.release.resolve()
    expect((await activation.result).diagnostic).toBeUndefined()
    await expect(access(join(root, '.agents/worktrees'))).rejects.toThrow()
  })

  it('restores the same retained checkout when a child cold-resumes', async () => {
    const { ctx, root, parent, model, start } = await setup()
    const { activation, path } = await start()
    expect(path).not.toBe(root)
    await writeFile(join(path, 'new.txt'), 'durable child work\n')
    model.release.resolve()
    await activation.result
    let resumed: Agent | undefined
    ctx.on('agent/created', ({ agent, source }) => {
      if (source === 'resume' && agent.id === activation.childId) resumed = agent
      return undefined
    })
    await ctx.subagents.sendMessage(parent, activation.childId, [{ type: 'text', text: 'read your retained work' }], {
      signal: new AbortController().signal, resumeDelivery: 'caller',
    })
    expect(resumed).toBeDefined()
    expect(ctx.workingDirectory.get(resumed!.session)).toBe(path)
    await resumed!.whenIdle()
    await vi.waitFor(() => { expect(ctx.agents.get(activation.childId)).toBeUndefined() }, { timeout: 20_000 })
    expect(await readFile(join(path, 'new.txt'), 'utf8')).toBe('durable child work\n')
    expect(isolationRecords(resumed!).filter(record => record.data && (record.data as { status: string }).status === 'active')).toHaveLength(2)
    expect(ctx.workingDirectory.get(parent.session)).toBe(root)
  })

  it('refuses to cold-resume a removed checkout instead of falling back to the parent', async () => {
    const { ctx, parent, model, start } = await setup()
    const { activation, path } = await start()
    model.release.resolve()
    await activation.result
    const resume = ctx.subagents.sendMessage(parent, activation.childId, [{ type: 'text', text: 'continue' }], {
      signal: new AbortController().signal, resumeDelivery: 'caller',
    })
    await expect(resume).rejects.toThrow('worktree was removed')
    await expect(resume).rejects.toMatchObject({ code: 'NOT_RESUMABLE', message: expect.stringContaining(path) })
    expect(model.calls).toBe(1)
    expect(ctx.agents.get(activation.childId)).toBeUndefined()
    await expect(access(path)).rejects.toThrow()
  })

  it('refuses to cold-resume a missing retained checkout instead of entering the parent cwd', async () => {
    const { ctx, root, parent, model, start } = await setup()
    const { activation, path } = await start()
    expect(path).not.toBe(root)
    await writeFile(join(path, 'new.txt'), 'retain first\n')
    model.release.resolve()
    await activation.result
    // This path is the exact service-created checkout in this test-owned repository.
    expect(path.startsWith(join(root, '.agents', 'worktrees'))).toBe(true)
    await rm(path, { recursive: true })
    const resume = ctx.subagents.sendMessage(parent, activation.childId, [{ type: 'text', text: 'continue' }], {
      signal: new AbortController().signal, resumeDelivery: 'caller',
    })
    await expect(resume).rejects.toThrow('missing or replaced')
    await expect(resume).rejects.toMatchObject({ code: 'NOT_RESUMABLE', message: expect.stringContaining(path) })
    expect(ctx.agents.get(activation.childId)).toBeUndefined()
    expect(model.calls).toBe(1)
    expect(ctx.workingDirectory.get(parent.session)).toBe(root)
  })

  it('does not reuse a fork ancestor isolation record', async () => {
    const { ctx, root, parent, model, start } = await setup()
    const ancestor: IsolationRecord = {
      version: 1, owner: parent.id, path: root, branch: 'main',
      baseCommit: await git(root, 'rev-parse', 'HEAD'), repositoryRoot: root,
      gitDirectory: await git(root, 'rev-parse', '--absolute-git-dir'),
      status: 'active', reason: 'ancestor record must not authorize the child checkout',
    }
    appendPluginRecord(parent.session, 'plugin:worktree/isolation', ancestor)
    model.release.resolve()
    parent.followup(createUserMessage({ content: [{ type: 'text', text: 'establish fork history' }], source: { kind: 'user' } }))
    await parent.whenIdle()
    const { activation, child, path } = await start('isolated-fork')
    expect(path).not.toBe(root)
    expect(child.session.inheritedEventCount).toBeGreaterThan(0)
    await activation.result
    expect(isolationRecords(child).at(-1)?.data).toMatchObject({ owner: child.id, path })
    expect(isolationRecords(child).map(record => record.data)).toContainEqual(ancestor)
    expect(ctx.workingDirectory.get(parent.session)).toBe(root)
  })

  it('retains checkout files when the isolation plugin unloads before the child stops', async () => {
    const { root, isolationFiber, start } = await setup()
    const { activation, child, path } = await start()
    expect(path).not.toBe(root)
    await writeFile(join(path, 'new.txt'), 'shutdown work\n')
    await isolationFiber.dispose()
    await activation.dispose()
    await activation.result
    expect(await readFile(join(path, 'new.txt'), 'utf8')).toBe('shutdown work\n')
    expect(isolationRecords(child).at(-1)?.data).toMatchObject({ status: 'retained', path })
  })

  it('does not execute configured Git clean filters while checking whether a child checkout is empty', async () => {
    const { root, model, start } = await setup()
    await writeFile(join(root, '.gitattributes'), '*.txt filter=cleanup-check -text\n')
    await git(root, 'add', '.gitattributes')
    await git(root, 'commit', '-m', 'filtered content')
    const { command, marker } = await filterCommand(root)
    await git(root, 'config', 'filter.cleanup-check.clean', command)
    const { activation, path } = await start()
    expect(path).not.toBe(root)
    model.release.resolve()
    const result = await activation.result
    await expect(access(marker)).rejects.toThrow()
    expect(result.diagnostic).toContain('removed')
  })

  it('does not reuse the former write policy when cleanup observes a narrowed child policy', async () => {
    const { ctx, root, model, start } = await setup()
    const { activation, child, path } = await start()
    expect(path).not.toBe(root)
    setSandboxMode(child.session, 'read-only')
    const confinement = vi.spyOn(ctx.sandbox, 'confine')
    model.release.resolve()
    const result = await activation.result
    expect(result.diagnostic).toContain('retained')
    expect(confinement.mock.calls[0]?.[1]).toMatchObject({ mode: 'read-only', workspaceRoot: root })
    expect(await readFile(join(path, 'tracked.txt'), 'utf8')).toBe('initial\n')
  })

  it('delivers worktree location in the runtime settlement notice, not as child-authored text', async () => {
    const { ctx, root, parent, model, start } = await setup()
    const { activation, path } = await start('isolated', 'parent')
    expect(path).not.toBe(root)
    await writeFile(join(path, 'new.txt'), 'deliverable\n')
    model.release.resolve()
    await activation.result
    await parent.whenIdle()
    const message = parent.session.snapshotEvents().find(event => event.type === 'user/message'
      && event.data.source.kind === 'subagent-settled')
    expect(message?.data).toMatchObject({ source: { kind: 'subagent-settled' } })
    expect(JSON.stringify(message?.data)).toContain(path.replaceAll('\\', '\\\\'))
    expect(ctx.workingDirectory.get(parent.session)).toBe(root)
  })
})
