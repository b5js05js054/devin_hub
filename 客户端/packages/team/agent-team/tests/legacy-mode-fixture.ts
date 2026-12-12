/** Real Loader/JSONL recovery with one test-owned directory and memoized context teardown. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, onTestFinished } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import { generationLogPath } from '@deepseek-ai/dsh-session-persistence-jsonl/src/format.ts'
import Subagents from '@deepseek-ai/dsh-subagent'
import * as Spawn from '@deepseek-ai/dsh-subagent-spawn-in-process'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import Team from '../src/index.ts'
import type { Config } from '../src/types.ts'

/** Identity in the literal released-format fixtures. */
export const LEGACY_ROOT = SessionId('legacy-root')

/** Fixtures contain V4 envelopes and historical Team payload version 2, never an inferred mode. */
export type LegacyFixture = 'board' | 'member' | 'ordinary' | 'foreign'

interface FixtureOptions {
  readonly before?: readonly boolean[]
  readonly after?: readonly boolean[]
}

/**
 * Allocate a private storage root; restart hosts share only this fixture's directory.
 * @param name - literal historical log; omission creates no stored Session.
 * @param options - explicit mode controls surrounding the historical facts.
 * @returns storage paths and the Loader host factory, all released after the test.
 */
export async function legacyModeFixture(name?: LegacyFixture, options: FixtureOptions = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-team-legacy-mode-'))
  const storage = join(directory, 'sessions')
  const hosts: (() => Promise<void>)[] = []
  onTestFinished(async () => {
    const failures: unknown[] = []
    for (const dispose of hosts.toReversed()) {
      try { await dispose() } catch (error: unknown) { failures.push(error) }
    }
    try { await rm(directory, { recursive: true, force: true }) } catch (error: unknown) { failures.push(error) }
    if (failures.length > 0) throw new AggregateError(failures, 'Legacy Team fixture cleanup failed')
  })

  if (name !== undefined) {
    const source = await readFile(new URL(`./fixtures/legacy-mode/${name}.v4.jsonl`, import.meta.url), 'utf8')
    const [header, ...facts] = source.trimEnd().split('\n').map(line => JSON.parse(line) as Record<string, unknown>)
    const mode = (enabled: boolean) => ({ type: 'team/mode', data: { enabled } })
    const events = [...(options.before ?? []).map(mode), ...facts, ...(options.after ?? []).map(mode)]
      .map((event, seq) => ({ ...event, seq, time: 1783951000001 + seq }))
    const path = generationLogPath(storage, undefined, LEGACY_ROOT, 4, 'none')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, [header, ...events].map(value => JSON.stringify(value)).join('\n') + '\n')
  }

  return {
    directory,
    storage,
    async open(config: Config = {}) {
      const ctx = new Context()
      let disposal: Promise<void> | undefined
      const dispose = () => disposal ??= ctx.fiber.dispose()
      hosts.push(dispose)
      await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
      const configPath = join(directory, `cordis-${hosts.length}.yml`)
      await writeFile(configPath, JSON.stringify([
        { name: 'cordis:persistence', config: { root: storage, compression: 'none' } },
        { name: 'cordis:loop', config: { agents: [] } },
        { name: 'cordis:subagents' },
        { name: 'cordis:spawn', config: { providerName: 'spawn' } },
        { id: 'team', name: 'cordis:team', config },
      ]))
      await ctx.plugin(Loader)
      Object.assign(ctx.loader.builtins, {
        include: Include, persistence: Jsonl, loop: AgentLoop, subagents: Subagents, spawn: Spawn, team: Team,
      })
      await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
      await ctx.loader.await()
      expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined)).toEqual([])
      let teamEntryId = [...ctx.loader.entries()].find(item => item.options.id === 'team')!.id
      ctx.llm.registerAdapter(['fixture'], new MockAdapter([textResponse('Finished the new teammate task.')]))
      return {
        ctx,
        dispose,
        resume: () => ctx.agents.resume({
          resumeSessionId: LEGACY_ROOT, agentOptions: { provider: 'fixture', model: 'fixture' },
        }),
        async reloadTeam(next: Config) {
          const entry = ctx.loader.resolve(teamEntryId)
          // Capture the first disposal promise before remove() calls dispose again.
          const unloading = entry.fiber!.dispose()
          ctx.loader.remove(entry.id)
          await unloading
          teamEntryId = await ctx.loader.create({ name: 'cordis:team', config: next })
          await ctx.loader.await()
        },
      }
    },
  }
}
