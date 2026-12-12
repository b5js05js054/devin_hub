/** Creator teardown must stop its published external activation, not only its startup signal. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, readProfileManifest, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Llm, { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Access from '@deepseek-ai/dsh-api-remote-access'
import LocalFs from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Subagents, { type SubagentProvider, type SubagentResult } from '@deepseek-ai/dsh-subagent'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import ActionCards from '@deepseek-ai/dsh-client-ui-action-cards'
import type { ActionCardId } from '@deepseek-ai/dsh-client-ui-action-cards/types'
import * as creation from '../src/index.ts'

it('settles a published Creator activation and records cancellation when its Loader entry unloads', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-creation-lifecycle-'))
  const dir = join(home, 'profile')
  const childId = SessionId('stalled-external-creator')
  const outcome = Promise.withResolvers<SubagentResult>()
  const published = Promise.withResolvers<undefined>()
  let owner: Context | undefined
  const teardown: { unloading?: Promise<void> } = {}
  onTestFinished(async () => {
    outcome.resolve({ output: [], stopReason: 'aborted' })
    await teardown.unloading
    await owner?.fiber.dispose()
    await rm(home, { recursive: true, force: true })
  })
  initProfile(dir, [])
  await writeFile(join(home, 'package.json'), JSON.stringify({ name: 'installation', dependencies: {} }))
  const profile: ProfileContext = { name: 'creation-lifecycle', dir, home, cwd: home,
    patchPath: join(dir, 'cordis.patch.yml'), installAnchor: join(home, 'package.json'),
    startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  const provider: SubagentProvider = { name: 'spawn', inheritsParentContext: false,
    capabilities: { agentOptions: false, agentPreset: true, outputSchema: false, depthLimit: false },
    start: () => Promise.resolve({ id: childId, result: outcome.promise,
      dispose: () => { outcome.resolve({ output: [], stopReason: 'aborted' }); return Promise.resolve() },
    }),
  }
  await writeFile(join(dir, 'cordis.yml'), [
    '- name: cordis:sessions', '- name: cordis:projections', '- name: cordis:llm', '- name: cordis:systemPrompt',
    '- name: cordis:tools', '- name: cordis:agents', '- name: cordis:loop', '  config: { agents: [] }',
    '- name: cordis:access', '- name: cordis:cards', '- name: cordis:manager', '- name: cordis:fs',
    '- name: cordis:directory', '- name: cordis:subagents', '- name: cordis:provider', '- name: cordis:creation',
  ].join('\n'))
  const ended: string[] = []
  const ctx = await boot('creation-lifecycle', join(dir, 'cordis.yml'), [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    ctx.on('subagent/start', (info) => { if (info.id === childId) published.resolve(undefined) })
    ctx.on('subagent/end', (info) => { ended.push(info.id) })
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: Llm, systemPrompt: SystemPrompt,
      tools: Tools, agents: Agents, loop: AgentLoop, access: Access, cards: ActionCards, manager: PluginManager, fs: LocalFs,
      directory: WorkingDirectory, subagents: Subagents, creation,
      provider: { inject: ['subagents'], apply(ctx: Context) { ctx.subagents.registerProvider(provider) } },
    })
  })
  const { agent } = await ctx.agents.create({ sessionId: SessionId('lifecycle-parent'), meta: { cwd: home } })
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'create_personalized_page', title: 'New page', brief: 'Create on click',
      details: { slot: 'page' } }) + '\n```',
  }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const cardId = message.id as ActionCardId
  expect(await ctx.actionCards.act(agent, cardId, 'create')).toEqual({ status: 'accepted' })
  await published.promise
  const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:creation')
  expect(entry?.fiber).toBeDefined()
  if (entry?.fiber !== undefined) teardown.unloading = entry.fiber.dispose()
  await expect.poll(() => ended, { timeout: 1200 }).toEqual([childId])
  await teardown.unloading
  expect(ctx.actionCards.view(agent.session).decisions[cardId]).toMatchObject({ phase: 'failed', data: { reason: 'cancelled' } })
  expect(Object.keys(readProfileManifest('test', dir).dependencies ?? {})).toEqual([])
  expect(await ctx.actionCards.act(agent, cardId, 'create')).toEqual({ status: 'refused', reason: 'unavailable' })
})
