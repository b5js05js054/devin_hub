import { mountWorkingDirectoryFixture } from './working-directory-fixture.ts'
import { describe, expect, it, onTestFinished } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import FileSystem from '@deepseek-ai/dsh-fs-sandbox'
import SandboxPolicy from '@deepseek-ai/dsh-sandbox-policy'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import type { SessionEvent, TurnEndReason } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SubagentRuntime from '../src/index.ts'
import { SUBAGENT_DESCRIPTOR_VERSION } from '../src/descriptor.ts'
import { subagentIdentityProjectionDefinition, subagentTimingProjectionDefinition, type TimingState } from '../src/projection.ts'

function event(
  type: SessionEvent['type'],
  seq: number,
  time: number,
  reason: TurnEndReason = { kind: 'completed' },
): SessionEvent {
  return {
    type,
    seq,
    time,
    data: type === 'turn/end' ? { turn: 1, reason } : {},
  } as SessionEvent
}

function fold(events: SessionEvent[]) {
  let state: TimingState = subagentTimingProjectionDefinition.init()
  for (const item of events) state = subagentTimingProjectionDefinition.apply(state, item)
  return subagentTimingProjectionDefinition.wire.view(state)
}

describe('subagent timing projection', () => {
  it('preserves historical one-shot identity without inventing a label', () => {
    const descriptor = {
      ...event('subagent/descriptor', 1, 110),
      data: { version: SUBAGENT_DESCRIPTOR_VERSION, mode: 'one-shot', provider: 'spawn' },
    } as SessionEvent
    const state = subagentIdentityProjectionDefinition.apply(subagentIdentityProjectionDefinition.init(), descriptor)
    expect(subagentIdentityProjectionDefinition.wire.view(state)).toEqual({ mode: 'one-shot', seq: 1 })
  })

  it('registers with the optional session projection registry', async () => {
    const ctx = new Context()
    await ctx.plugin(SessionStore)
    await ctx.plugin(SessionProjectionRegistry)
    await mountWorkingDirectoryFixture(ctx)
    const serviceFiber = await ctx.plugin(SubagentRuntime)

    const before = ctx.sessionProjections.snapshot(ctx.sessions.create()).values
    expect(before.subagentTiming).toEqual({ settledMs: 0 })
    // The identity unit registers alongside timing; an empty log serves its
    // serializable null sentinel.
    expect(before.subagent).toBeNull()
    await serviceFiber.dispose()
    const after = ctx.sessionProjections.snapshot(ctx.sessions.create()).values
    expect(after.subagentTiming).toBeUndefined()
    expect(after.subagent).toBeUndefined()
  })

  it('resets inherited seed timing at the child descriptor and sums later completed turns', () => {
    expect(fold([
      event('turn/start', 0, 100),
      event('subagent/descriptor', 1, 110),
      event('turn/end', 2, 300),
      event('turn/start', 3, 1_000),
      event('subagent/descriptor', 4, 1_100),
      event('turn/end', 5, 4_100),
      event('turn/start', 6, 10_000),
      event('turn/end', 7, 12_000),
    ])).toEqual({ settledMs: 5_100, lastTurnCompleted: true, lastTurnOutcome: 'completed' })
  })

  it('exposes an open turn start and never subtracts time for reversed boundaries', () => {
    expect(fold([
      event('turn/start', 0, 1_000),
      event('subagent/descriptor', 1, 1_100),
      event('turn/end', 2, 900),
      event('turn/start', 3, 2_000),
      event('assistant/attempt', 4, 2_500),
    ])).toEqual({ settledMs: 0, active: { since: 2_000, through: 2_500 } })
  })

  it('projects successful, failed, cancelled, and interrupted outcomes without closing an open turn', () => {
    const prefix = [event('turn/start', 0, 100), event('subagent/descriptor', 1, 110)]
    expect(fold([...prefix, event('turn/end', 2, 200)])).toEqual({
      settledMs: 100, lastTurnCompleted: true, lastTurnOutcome: 'completed',
    })
    expect(fold([...prefix, event('turn/end', 2, 200, { kind: 'error', error: { message: 'failed', code: 'UNKNOWN' } })]))
      .toEqual({ settledMs: 100, lastTurnCompleted: false, lastTurnOutcome: 'failed' })
    expect(fold([...prefix, event('turn/end', 2, 200, { kind: 'aborted', reason: { kind: 'user' } })]))
      .toEqual({ settledMs: 100, lastTurnCompleted: false, lastTurnOutcome: 'cancelled' })
    expect(fold([...prefix, event('turn/end', 2, 200, { kind: 'interrupted' })]))
      .toEqual({ settledMs: 100, lastTurnCompleted: false, lastTurnOutcome: 'interrupted' })
    expect(fold([...prefix, event('turn/end', 2, 200), event('turn/start', 3, 300)]))
      .toEqual({ settledMs: 100, active: { since: 300, through: 300 } })
  })

  it.each([
    [{ kind: 'forked' }, 'interrupted'],
    [{ kind: 'blocked' }, 'stopped'],
    [{ kind: 'max-tokens' }, 'stopped'],
  ] satisfies [TurnEndReason, string][])('does not claim success for %j', (reason, outcome) => {
    expect(fold([event('turn/start', 0, 100), event('subagent/descriptor', 1, 110), event('turn/end', 2, 200, reason)]))
      .toEqual({ settledMs: 100, lastTurnCompleted: false, lastTurnOutcome: outcome })
  })

  it('publishes committed turn outcomes and clears the previous outcome through a real Loader composition', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'subagent-outcome-loader-'))
    const ctx = new Context()
    onTestFinished(async () => {
      await ctx.fiber.dispose()
      // Only this test owns the directory returned by mkdtemp.
      await rm(directory, { recursive: true, force: true })
    })
    const path = join(directory, 'cordis.yml')
    await writeFile(path, JSON.stringify([
      { name: 'cordis:sessions' },
      { name: 'cordis:projections' },
      { name: 'cordis:prompt' },
      { name: 'cordis:policy', config: { mode: 'danger-full-access', workspaceRoot: directory } },
      { name: 'cordis:fs', config: { cwd: directory } },
      { name: 'cordis:directory', config: { defaultDirectory: directory } },
      { name: 'cordis:subagents' },
    ]))
    await ctx.plugin(Loader)
    Object.assign(ctx.loader.builtins, { include: Include, sessions: SessionStore, projections: SessionProjectionRegistry,
      prompt: SystemPrompt, policy: SandboxPolicy, fs: FileSystem, directory: WorkingDirectory, subagents: SubagentRuntime })
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
    await ctx.loader.await()
    const child = ctx.sessions.create()
    child.append('turn/start', { turn: 1 })
    child.append('subagent/descriptor', { version: SUBAGENT_DESCRIPTOR_VERSION, mode: 'continuable', provider: 'spawn', label: 'worker' })
    expect(ctx.sessionProjections.snapshot(child).values.subagentTiming?.lastTurnOutcome).toBeUndefined()
    const settlements: readonly [TurnEndReason, string][] = [
      [{ kind: 'completed' }, 'completed'],
      [{ kind: 'error', error: { message: 'provider unavailable', code: 'UNKNOWN' } }, 'failed'],
      [{ kind: 'aborted', reason: { kind: 'user' } }, 'cancelled'],
      [{ kind: 'interrupted' }, 'interrupted'],
      [{ kind: 'blocked' }, 'stopped'],
    ]
    for (const [index, [reason, outcome]] of settlements.entries()) {
      if (index > 0) child.append('turn/start', { turn: index + 1 })
      expect(ctx.sessionProjections.snapshot(child).values.subagentTiming?.lastTurnOutcome).toBeUndefined()
      child.append('turn/end', { turn: index + 1, reason })
      expect(ctx.sessionProjections.snapshot(child).values.subagentTiming).toMatchObject({
        lastTurnCompleted: outcome === 'completed', lastTurnOutcome: outcome,
      })
    }
    const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:subagents')!
    await entry.fiber!.dispose()
    expect(ctx.sessionProjections.snapshot(child).values.subagentTiming).toBeUndefined()
  })

  it('ignores completed pre-descriptor turns and unrelated events', () => {
    const initial = subagentTimingProjectionDefinition.init()
    expect(subagentTimingProjectionDefinition.apply(
      initial,
      event('assistant/attempt', 0, 1),
    )).toBe(initial)
    expect(subagentTimingProjectionDefinition.apply(
      initial,
      event('turn/end', 1, 2),
    )).toBe(initial)
    const descriptor = subagentTimingProjectionDefinition.apply(
      initial,
      event('subagent/descriptor', 2, 3),
    )
    expect(subagentTimingProjectionDefinition.apply(
      descriptor,
      event('turn/end', 3, 4),
    )).toBe(descriptor)
    expect(fold([
      event('turn/start', 0, 100),
      event('turn/end', 1, 200),
      event('subagent/descriptor', 2, 300),
    ])).toEqual({ settledMs: 0 })
  })
})
