/** Explicit recommendation clicks through the shared admitted-card executor. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import LlmRuntime, { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Access from '@deepseek-ai/dsh-api-remote-access'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import ActionCards from '@deepseek-ai/dsh-client-ui-action-cards'
import type { ActionCardId } from '@deepseek-ai/dsh-client-ui-action-cards/types'
import PluginRecommendations from '../src/index.ts'
import { enableRecommendation } from '../src/enable.ts'

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-recommendation-'))
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); await rm(home, { recursive: true, force: true }) })
  const dir = join(home, 'profile')
  const name = '@deepseek-ai/dsh-experimental-session-search'
  initProfile(dir, [])
  const bundle = join(home, 'node_modules', name)
  await mkdir(bundle, { recursive: true })
  await writeFile(join(home, 'package.json'), JSON.stringify({ name: 'installation', dependencies: { [name]: '1.0.0' } }))
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  await writeFile(join(bundle, 'cordis.patch.yml'), '[]')
  const profile: ProfileContext = { name: 'recommendations', dir, home, cwd: home, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  await writeFile(join(dir, 'cordis.yml'), [
    '- name: cordis:sessions', '- name: cordis:projections', '- name: cordis:llm', '- name: cordis:systemPrompt',
    '- name: cordis:tools', '- name: cordis:agents', '- name: cordis:loop', '  config: { agents: [] }',
    '- name: cordis:access', '- name: cordis:cards', '- name: cordis:manager', '- name: cordis:recommendations',
  ].join('\n'))
  const ctx = await boot('recommendations', join(dir, 'cordis.yml'), [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: LlmRuntime, systemPrompt: SystemPrompt,
      tools: Tools, agents: AgentRegistry, loop: AgentLoop, access: Access, cards: ActionCards, manager: PluginManager,
      recommendations: PluginRecommendations })
  })
  const { agent } = await ctx.agents.create({ sessionId: SessionId('recommendation-root') })
  return { ctx, agent, dir, name }
}

it('changes a real profile only after an admitted card action and unregisters its executor on unload', async () => {
  const { ctx, agent, dir, name } = await fixture()
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'enable_official_plugin', title: 'Optional plugin', brief: 'Enable only on click',
      details: { name } }) + '\n```' }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const cardId = message.id as ActionCardId
  expect(ctx.actionCards.view(agent.session).proposals[cardId]).toBeDefined()
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual([])
  expect(ctx.actionCards.view(agent.session).decisions[cardId]).toBeUndefined()
  expect(await ctx.actionCards.act(agent, cardId, 'enable')).toMatchObject({ status: 'settled',
    decision: { phase: 'enabled', data: { application: 'restart-required' } } })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toContain(name)
  expect([...agent.session.readonlyView().snapshotEvents()].at(-1)).toMatchObject({ type: 'action-cards/decision',
    data: { cardId, phase: 'enabled', data: { application: 'restart-required' } } })
  const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:recommendations')
  expect(entry?.fiber).toBeDefined()
  await entry?.fiber?.dispose()
  expect(await ctx.actionCards.act(agent, cardId, 'enable')).toEqual({ status: 'refused', reason: 'unavailable' })
})

it('installs only the Host offered target and records failed activation separately from installation', async () => {
  const changes: string[] = []
  const listed = [{ name: '@deepseek-ai/dsh-example', official: true, optional: false, availability: 'missing' as const, installed: false, enabled: false, removable: false, rows: [], overrides: [],
    installTarget: { spec: '@deepseek-ai/dsh-example@1.0.0', version: '1.0.0' } }]
  const result = await enableRecommendation('@deepseek-ai/dsh-example', undefined, {
    listBundles: async () => listed,
    installBundle: async (spec) => { changes.push(spec); return { changed: true, application: 'restart-required', stage: 'install', target: spec } },
    setBundleEnabled: async (name) => { changes.push(name); throw new Error('not used') },
  })
  expect(changes).toEqual(['@deepseek-ai/dsh-example@1.0.0'])
  expect(result).toEqual({ phase: 'enabled', data: { application: 'restart-required' } })
  expect(await enableRecommendation('unlisted', undefined, { listBundles: async () => listed, installBundle: async () => { throw new Error('Unlisted packages cannot install') },
    setBundleEnabled: async () => { throw new Error('Unlisted packages cannot enable') } })).toEqual({ phase: 'failed', data: { reason: 'unavailable' } })
})
