/** Real Renderer/Slots and Host card actions; TestSessions supplies only the standard Session scope adapter. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { act } from '@testing-library/react'
import { onTestFinished } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import { boot } from '@deepseek-ai/dsh-app-boot'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { TestRemote, TestSessions, allowAllAccessPlugin } from '@deepseek-ai/dsh-client-test-runtime'
import * as renderer from '@deepseek-ai/dsh-client-ui-renderer/client'
import * as session from '@deepseek-ai/dsh-client-ui-session/client'
import type { HostObservable, InjectFace, PropsRenderSlots } from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ActionBodyOwner } from '@deepseek-ai/dsh-client-ui-action-cards/client'
import type { ActionCardResult, ActionCardView } from '@deepseek-ai/dsh-client-ui-action-cards/types'
import type { actionFixture } from './host-fixture.ts'
import * as creation from '../src/client/index.ts'
import * as recommendations from '@deepseek-ai/dsh-client-ui-plugin-recommendations/client'

interface ViewInjected {
  hooks: { cards: HostObservable<ActionCardView> }
  reference: SessionReference
  act: ActionBodyOwner['act']
}
type ViewProps = PropsRenderSlots<'action.cards.body'> & InjectFace<ViewInjected>
function Cards({ renderSlot, SessionProvider, useCards, reference, act }: ViewProps) {
  const view = useCards(value => value)
  return <SessionProvider session={reference}>
    {Object.values(view.proposals).map(proposal => <section key={proposal.cardId} aria-label={proposal.title}>
      <h2>{proposal.title}</h2>
      {renderSlot('action.cards.body', { proposal, decision: view.decisions[proposal.cardId], act }, { entryKey: proposal.action })}
    </section>)}
  </SessionProvider>
}

export async function cardUi(host: Awaited<ReturnType<typeof actionFixture>>) {
  const file = join(host.home, 'client.cordis.yml')
  await writeFile(file, [ '- name: cordis:renderer', '- name: cordis:data', '- name: cordis:access',
    '- name: cordis:session', '- name: cordis:locale', '- name: cordis:owner',
    '- name: cordis:creation', '- name: cordis:recommendations',
  ].join('\n'))
  const cards = createSnapshotStore(host.ctx.actionCards.view(host.agent.session))
  const results: (ActionCardResult | string)[] = []
  let owner: Context | undefined
  let unmount: (() => void) | undefined
  const container = document.createElement('div')
  document.body.append(container)
  onTestFinished(async () => {
    await act(async () => { unmount?.(); await owner?.fiber.dispose() })
    container.remove()
  })
  const ctx = await boot('card-ui', file, [], (ctx) => {
    owner = ctx
    Object.assign(ctx.loader.builtins, { renderer, session, creation, recommendations, access: allowAllAccessPlugin,
      data: { async apply(ctx: Context) {
        new TestRemote(ctx)
        const sessions = new TestSessions(async (work) => { await act(async () => { await work() }) }, ctx)
        ctx.provide('sessions', sessions)
        await sessions.add({ id: host.agent.id })
      } },
      locale: { inject: ['slots'], apply(ctx: Context) {
        const locale = new LocaleRuntime(ctx)
        locale.setLocale('en')
        ctx.provide('locale', locale)
        ctx.slots.installLocale(locale)
      } },
      owner: { inject: ['slots', 'sessions'], async apply(ctx: Context) {
        const reference = ctx.sessions.retain(host.agent.id, { source: 'controllerOperation' })
        await reference.ready
        ctx.effect(() => () => { reference.release() })
        ctx.effect(() => host.ctx.sessionProjections.onChanged((session, key) => {
          if (session === host.agent.session && key === 'actionCards') cards.set(host.ctx.actionCards.view(session))
        }))
        ctx.slots.register({ name: 'root', children: { 'action.cards.body': { kind: 'keyed', scope: 'session' } },
          inject: (): ViewInjected => ({ hooks: { cards }, reference,
            act: async (verb, payload) => {
              const proposal = Object.values(cards.getSnapshot().proposals)[0]
              if (proposal === undefined) return Promise.resolve(undefined)
              try {
                const result = await host.ctx.actionCards.act(host.agent, proposal.cardId, verb, payload)
                results.push(result)
                return result
              } catch (error) {
                results.push(error instanceof Error ? error.stack ?? String(error) : String(error))
                throw error
              }
            },
          }),
        }, Cards)
      } },
    })
  })
  await act(async () => { unmount = ctx.uiRenderer.mount(container) })
  return { ctx, container, results }
}
