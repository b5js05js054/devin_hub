/** Real action-card Host, Client entry, Gateway, and Connection; TestSessions transports only Host projection snapshots. */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { act, within } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot, initProfile, type ProfileContext } from '@deepseek-ai/dsh-app-boot'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions, { SessionId } from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import Llm, { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import Access from '@deepseek-ai/dsh-api-remote-access'
import { ClientAccessState } from '@deepseek-ai/dsh-api-remote-access/src/client/state.ts'
import Typert from '@deepseek-ai/dsh-typert-registry'
import HostGateway from '@deepseek-ai/dsh-api-gateway'
import * as ClientGateway from '@deepseek-ai/dsh-api-gateway/client'
import * as HostConnection from '@deepseek-ai/dsh-client-connection'
import { installConnection } from '@deepseek-ai/dsh-client-connection/client'
import { createWebConnectionRpc } from '@deepseek-ai/dsh-client-connection/src/client/rpc.ts'
import * as RemoteEvents from '@deepseek-ai/dsh-api-remotes'
import PluginManager from '@deepseek-ai/dsh-plugin-manager'
import Recommendations from '@deepseek-ai/dsh-client-ui-plugin-recommendations'
import * as RecommendationUi from '@deepseek-ai/dsh-client-ui-plugin-recommendations/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { TestSessions } from '@deepseek-ai/dsh-client-test-runtime'
import * as Renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as UiSession from '@deepseek-ai/dsh-client-ui-session/client'
import type { TurnTailOwnerProps } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import ActionCards from '../src/index.ts'
import * as ActionCardsUi from '../src/client/index.ts'
import { TYPERT } from '../lib/typert.host.js'

interface ShellInjected {
  readonly reference: ReturnType<TestSessions['retain']>
  readonly tail: TurnTailOwnerProps
}
function Shell({ SessionProvider, renderSlot, reference, tail }: PropsRenderSlots<'conversation.chat.turnTail'> & InjectFace<ShellInjected>) {
  return <main><SessionProvider session={reference}>
    {renderSlot('conversation.chat.turnTail', tail)}
  </SessionProvider></main>
}

/** Boot both Loader trees without pre-mounting the Client's actionCards namespace or calling Host actions from UI callbacks. */
export async function gatewayClient() {
  const home = await mkdtemp(join(tmpdir(), 'dsh-action-card-client-'))
  const dir = join(home, 'profile')
  let hostOwner: Context | undefined
  let clientOwner: Context | undefined
  let unmount: (() => void) | undefined
  const container = document.createElement('div')
  document.body.append(container)
  onTestFinished(async () => {
    try {
      await act(async () => { unmount?.(); await clientOwner?.fiber.dispose() })
    } finally {
      container.remove()
      try { await hostOwner?.fiber.dispose() } finally { await rm(home, { recursive: true, force: true }) }
    }
  })
  initProfile(dir, [])
  const name = '@deepseek-ai/dsh-experimental-session-search'
  const bundle = join(home, 'node_modules', name)
  await mkdir(bundle, { recursive: true })
  await writeFile(join(home, 'package.json'), JSON.stringify({ name: 'installation', dependencies: { [name]: '1.0.0' } }))
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  await writeFile(join(bundle, 'cordis.patch.yml'), '[]')
  const profile: ProfileContext = { name: 'card-client', dir, home, cwd: home, patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: join(home, 'package.json'), startedBundles: [], overlays: [], telemetryDisabledEnv: undefined }
  await writeFile(join(dir, 'cordis.yml'), JSON.stringify([
    ...['sessions', 'projections', 'llm', 'prompt', 'tools', 'agents', 'access', 'typert', 'gateway', 'descriptors',
      'cards', 'manager', 'recommendations', 'remoteEvents'].map(value => ({ name: `cordis:${value}` })),
    { name: 'cordis:loop', config: { agents: [] } },
    { name: 'cordis:connection', config: { authentication: 'external' } },
  ]))
  const host = await boot('card-client-host', join(dir, 'cordis.yml'), [], ctx => {
    hostOwner = ctx
    ctx.provide('profileContext', profile)
    Object.assign(ctx.loader.builtins, { sessions: Sessions, projections: Projections, llm: Llm, prompt: SystemPrompt, tools: Tools,
      agents: Agents, loop: AgentLoop, access: Access, typert: Typert, gateway: HostGateway, connection: HostConnection,
      cards: ActionCards, manager: PluginManager, recommendations: Recommendations, remoteEvents: RemoteEvents,
      descriptors: { inject: ['typert'], apply(ctx: Context) {
        ctx.typert.resources.register('session', { field: 'sessionId' })
        ctx.typert.register(TYPERT)
      } },
    })
  })
  const { agent } = await host.agents.create({ sessionId: SessionId('card-client-root') })
  const start = agent.session.append('turn/start', { turn: 0 })
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'enable_official_plugin', title: 'Optional search',
      brief: 'Enable only on click', details: { name } }) + '\n```',
  }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const end = agent.session.append('turn/end', { turn: 0, reason: { kind: 'completed' } })
  const tail: TurnTailOwnerProps = { seq: end.seq, openFile: () => { throw new Error('This card does not open files') },
    turn: { turn: 0, start, end, status: 'closed', steps: [],
      data: { get: () => undefined, source: () => ({ getSnapshot: () => undefined, subscribe: () => () => {} }) } } }
  const peer = host.connection.createPeer({ principal: { kind: 'owner' } })
  const shared = host.connection.createSharedFetchHandler('/api')
  const requests: string[] = []
  const file = join(home, 'client.cordis.yml')
  await writeFile(file, JSON.stringify(['cards', 'recommendations', 'shell', 'session', 'renderer', 'gateway', 'carrier', 'typert']
    .map(value => ({ name: `cordis:${value}` }))))
  const ctx = await boot('card-client', file, [], ctx => {
    clientOwner = ctx
    Object.assign(ctx.loader.builtins, { cards: ActionCardsUi, recommendations: RecommendationUi, session: UiSession,
      renderer: Renderer, gateway: ClientGateway, typert: Typert,
      carrier: { async apply(ctx: Context) {
        installConnection(ctx, { interactions: 'answer', transport: { rpc: createWebConnectionRpc((input, init) => {
          requests.push(String(input))
          return shared.fetch(new Request(new URL(String(input), 'http://host.invalid/'), init), peer)
        }, async function* (endpoint, payload, signal, uplink) {
          yield* await host.typertGateway.wireStream.open(endpoint, payload, uplink ?? empty(), peer, signal)
        }) } })
        const access = new ClientAccessState({ type: 'baseline', owner: true })
        ctx.provide('remoteAccess', { source: (kind: string, id: string, action: string) =>
          kind === 'global' ? access.global(action) : access.resource(kind, id, action) })
        const sessions = new TestSessions(async work => { await act(async () => { await work() }) }, ctx)
        ctx.provide('sessions', sessions)
        await sessions.add({ id: agent.id })
        await sessions.setProjection(agent.id, 'actionCards', host.actionCards.view(agent.session))
        ctx.effect(() => host.sessionProjections.onChanged((changed, key) => {
          if (changed === agent.session && key === 'actionCards') {
            void sessions.setProjection(agent.id, key, host.actionCards.view(changed))
          }
        }))
      } },
      shell: { inject: ['slots', 'sessions'], async apply(ctx: Context) {
        const locale = new LocaleRuntime(ctx)
        locale.setLocale('en')
        ctx.provide('locale', locale)
        ctx.slots.installLocale(locale)
        const reference = ctx.sessions.retain(agent.id, { source: 'controllerOperation' })
        await reference.ready
        ctx.effect(() => () => { reference.release() })
        ctx.slots.register({ name: 'root', children: { 'conversation.chat.turnTail': { kind: 'list', scope: 'session' } },
          inject: (): ShellInjected => ({ reference, tail }),
        }, Shell)
      } },
    })
  })
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  const entry = () => {
    const value = [...ctx.loader.entries()].find(value => value.options.name === 'cordis:cards')
    if (value === undefined) throw new Error('Action Cards Client Loader entry is absent')
    return value
  }
  return { host, agent, ctx, dir, name, requests, view: within(container), entry }
}

async function* empty(): AsyncIterable<never> {}
