import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import type { PresetDefinition } from '@deepseek-ai/dsh-agent-preset-registry'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import SessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import Subagents from '@deepseek-ai/dsh-subagent'
import { afterEach, expect, it, vi } from 'vitest'
import { maxTokensResponse, MockAdapter, textResponse } from '../../../packages/core/agent-loop/tests/mock-adapter.ts'
import { mountExpertIdentityFixture } from './expert-identity-fixture.ts'

interface Recipe {
  persona: string
  toolFilter: { deny: string[] } | null
  expertName: string
}

const moduleUrl = new URL('../bundled-plugins/bailan-expert-orchestrator/lib/summon-preset.js', import.meta.url)
const { readSummonPreset, saveSummonPreset, summonPresetKey }: {
  readSummonPreset: (dst: string, id: string) => PresetDefinition | undefined
  saveSummonPreset: (dst: string, id: string, input: Recipe) => void
  summonPresetKey: (input: Recipe) => string
} = await import(moduleUrl.href)

const recipe = { persona: 'QA expert persona', toolFilter: { deny: ['summon_expert'] }, expertName: 'QA expert' }
const id = 'expert-orchestrator-summon-' + summonPresetKey(recipe)
const roots: string[] = []
function newRoot() {
  const root = mkdtempSync(join(tmpdir(), 'expert-preset-resume-'))
  roots.push(root)
  return root
}
afterEach(() => {
  vi.unstubAllEnvs()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

it('rebuilds the exact saved expert persona and restrictions without using the current expert profile', () => {
  const root = newRoot()
  saveSummonPreset(root, id, recipe)
  saveSummonPreset(root, id, { ...recipe, expertName: 'Renamed expert' })

  const preset = readSummonPreset(root, id)
  expect(preset).toMatchObject({ id, name: expect.stringContaining('QA expert') })
  expect(preset?.plugins[0]).toMatchObject({ id: 'persona', config: { prefix: recipe.persona } })
  expect(preset?.plugins.at(-1)).toMatchObject({ id: 'summon-restrict', config: recipe.toolFilter })
  expect(preset?.plugins.some(row => row.id === 'delegation')).toBe(false)
  expect(readdirSync(join(root, 'summon-presets'))).toEqual([id + '.json'])
})

it('does not restore an unknown id, a path, or a record with changed restrictions', () => {
  const root = newRoot()
  expect(readSummonPreset(root, id)).toBeUndefined()
  expect(readSummonPreset(root, '../expert-sources/teams')).toBeUndefined()

  saveSummonPreset(root, id, recipe)
  const file = join(root, 'summon-presets', id + '.json')
  writeFileSync(file, JSON.stringify({ ...recipe, toolFilter: null }))
  expect(() => readSummonPreset(root, id)).toThrow('does not match its id')
  writeFileSync(file, JSON.stringify({ ...recipe, toolFilter: { deny: [false] } }))
  expect(() => readSummonPreset(root, id)).toThrow('Invalid expert preset recovery record')
})

const notice = '[Automated safety check interrupted this reply — please rephrase slightly and retry.]'

it.each([notice, 'Sample reviewed.'])('returns a cold-resumed expert result only through the tool after a token cutoff (%s)', async closingText => {
  const root = newRoot()
  vi.stubEnv('DSH_HOME', root)
  vi.stubEnv('CLAUDE_CONFIG_DIR', join(root, '.claude'))
  vi.stubEnv('DSH_EXPERT_RESUME', '1')
  const merged = join(root, 'expert-sources', 'merged')
  mkdirSync(merged, { recursive: true })
  writeFileSync(join(merged, 'roster.json'), JSON.stringify({ core: [{ name: 'receipt-reviewer', file: 'reviewer.md' }] }))
  const { registerExpertTools } = await import(new URL('../bundled-plugins/bailan-expert-orchestrator/lib/tools.js', import.meta.url).href)
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    await mountExpertIdentityFixture(ctx, join(root, 'identity'))
    await ctx.plugin(Persistence, { root: join(root, 'sessions') })
    await ctx.plugin(SessionQuery, { path: join(root, 'query.sqlite'), openAt: 'never' })
    await ctx.plugin(AgentLoop, { agents: [] })
    await ctx.plugin(Subagents)
    const capabilities = { agentOptions: true, depthLimit: true, outputSchema: false, agentPreset: false, persona: true, toolFilter: true }
    ctx.subagents.registerProvider({ name: 'spawn', capabilities, inheritsParentContext: false, prepareContinuable: async () => ({}) })
    registerExpertTools(ctx, { dst: root, autoClaim: false, getExpertContentImpl: () => ({ content: 'Review the sample.' }) })
    const model = new MockAdapter([maxTokensResponse('Sample partially reviewed.'), textResponse(closingText)])
    ctx.llm.registerAdapter(['mock'], model)
    const parent = await ctx.agentLoop.create(SessionId('review-parent'), { provider: 'mock', model: 'mock' })
    await ctx.workingDirectory.set(parent, root)
    ctx.on('agent/pre-step', async ({ agent }, next) => agent === parent ? { kind: 'reject' } : next())
    const ends: string[] = []
    const childIds = new Set<string>()
    ctx.on('subagent/end', info => { ends.push(info.stopReason); childIds.add(info.id) })
    const result = await ctx.tools.execute({
      name: 'summon_expert', agent: parent, callId: ToolCallId('review'), signal: new AbortController().signal,
      arguments: { expert: 'receipt-reviewer', task: 'Review the sample.', readOnly: true },
    })
    expect(ends, JSON.stringify(result.content)).toEqual(['max-tokens', 'completed'])
    expect(childIds.size).toBe(1)
    expect(model.requests).toHaveLength(2)
    if (closingText === notice) {
      expect(result.isError, JSON.stringify(result.content)).toBe(true)
      expect(result.content).toMatchObject([{ text: expect.stringContaining('已中断') }])
      expect(JSON.stringify(result.content)).not.toContain(notice)
    } else {
      expect(result.isError, JSON.stringify(result.content)).toBe(false)
      expect(result.value).toMatchObject({ answer: expect.stringContaining('Sample reviewed.') })
    }
    await ctx.subagents.waitForChildren(parent)
    const parentInbox = parent.session.snapshotEvents().flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted : [])
    expect(parentInbox.filter(message => message.source.kind === 'subagent-settled')).toEqual([])
  } finally {
    await ctx.fiber.dispose()
  }
}, 30_000)
