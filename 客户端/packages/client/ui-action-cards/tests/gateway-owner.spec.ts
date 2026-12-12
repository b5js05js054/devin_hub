/** Generated action-card descriptors dispatch through the real Gateway and owner policy. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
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
import Typert from '@deepseek-ai/dsh-typert-registry'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import Recommendations from '@deepseek-ai/dsh-client-ui-plugin-recommendations'
import ActionCards from '../src/index.ts'
// This artifact case consumes the current Host descriptor emitted by the Lead; it never regenerates it.
import { TYPERT } from '../lib/typert.host.js'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'card-reader': { readonly kind: 'card-reader' } }
}

it('refuses a Session-authorized guest profile change while the owner enables the logged offered bundle', async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-cards-gateway-'))
  const dir = join(home, 'profile')
  let owner: Context | undefined
  onTestFinished(async () => { await owner?.fiber.dispose(); await rm(home, { recursive: true, force: true }) })
  initProfile(dir, [])
  const name = '@deepseek-ai/dsh-experimental-session-search'
  const bundle = join(home, 'node_modules', name)
  await mkdir(bundle, { recursive: true })
  await writeFile(join(home, 'package.json'), JSON.stringify({ name: 'installation', dependencies: { [name]: '1.0.0' } }))
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  await writeFile(join(bundle, 'cordis.patch.yml'), '[]')
  const profile: ProfileContext = { name: 'cards-gateway', dir, home, cwd: home, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  await writeFile(join(dir, 'cordis.yml'), [ '- name: cordis:sessions', '- name: cordis:projections', '- name: cordis:llm',
    '- name: cordis:prompt', '- name: cordis:tools', '- name: cordis:agents', '- name: cordis:loop', '  config: { agents: [] }',
    '- name: cordis:access', '- name: cordis:typert', '- name: cordis:gateway', '- name: cordis:descriptors',
    '- name: cordis:cards', '- name: cordis:manager', '- name: cordis:recommendations',
  ].join('\n'))
  const ctx = await boot('cards-gateway', join(dir, 'cordis.yml'), [], (ctx) => {
    owner = ctx
    ctx.provide('profileContext', profile)
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: Llm, prompt: SystemPrompt, tools: Tools,
      agents: Agents, loop: AgentLoop, access: Access, typert: Typert, gateway: Gateway, cards: ActionCards,
      manager: PluginManager, recommendations: Recommendations, descriptors: { inject: ['typert', 'remoteAccess'], apply(ctx: Context) {
        ctx.typert.resources.register('session', { field: 'sessionId' })
        ctx.typert.register(TYPERT)
        ctx.remoteAccess.registerPolicy('card-reader', { bindings: () => [{
          resource: { kind: 'session', id: SessionId('gateway-parent') },
          role: { name: 'cards-reader', resource: 'session', actions: ['actionCards/act'] },
        }] })
      } },
    })
  })
  const { agent } = await ctx.agents.create({ sessionId: SessionId('gateway-parent') })
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'enable_official_plugin', title: 'Optional plugin',
      brief: 'Enable only after authorization', details: { name } }) + '\n```',
  }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const guest = new Peer(ctx, { principal: { kind: 'card-reader' } })
  const local = new Peer(ctx, { principal: { kind: 'owner' } })
  const request = { namespace: 'actionCards', method: 'act', args: { agentId: agent.id, cardId: message.id, verb: 'enable' } }
  expect(await ctx.typertGateway.invoke({ ...request, peer: guest })).toEqual({ status: 'refused', reason: 'access-denied' })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toEqual([])
  expect(ctx.actionCards.view(agent.session).decisions[message.id]).toBeUndefined()
  expect(await ctx.typertGateway.invoke({ ...request, peer: local })).toMatchObject({ status: 'settled', decision: { phase: 'enabled' } })
  expect(readProfileManifest('test', dir).dsh?.profile?.bundles).toContain(name)
})
