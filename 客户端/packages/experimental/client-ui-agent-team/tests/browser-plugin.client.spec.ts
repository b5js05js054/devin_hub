import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { TeamAction, type TeamActionInjected } from '../src/client/TeamAction.tsx'
import { registerAgentTeamUi as apply, inject } from '../src/client/mount.ts'
import { apply as nodeApply } from '../src/index.ts'

const SESSION = 'team-session' as SessionId
const CHILD = 'team-child' as SessionId

const PARENT = 'team-parent' as SessionId

async function bench(options: { addressed?: boolean; grandchild?: boolean } = {}) {
  const ctx = new Context()
  const navigation: unknown[] = []
  ctx.provide('remote', { agentTeams: { setEnabled: async (id: SessionId, enabled: boolean) => {
    navigation.push(['mode', id, enabled])
    return { ok: true, value: undefined }
  } } } as never)
  let mainSessionId = options.addressed === true ? CHILD : SESSION
  ctx.provide('sessions', {
    list: { getSnapshot: () => ({ byId: options.grandchild ? { [PARENT]: { id: PARENT, origin: 'subagent', parentId: SESSION } } : {} }) },
    binding: (id: SessionId) => options.addressed === true && id === CHILD
      ? { session: { getSnapshot: () => ({
        subagent: {
          address: {
            parentSessionId: options.grandchild ? PARENT : SESSION,
            childSessionId: CHILD,
            mode: 'continuable' as const,
          },
        },
      }) } }
      : undefined,
    refreshProjections: (id: SessionId) => {
      navigation.push(['refresh', id])
      return Promise.resolve()
    },
    retainInfo: (id: SessionId) => ({
      getSnapshot: () => ({
        referenceCount: id === mainSessionId ? 1 : 0,
        retainedBy: id === mainSessionId ? { mainView: 1 } : {},
      }),
      subscribe: () => () => {},
    }),
  })
  ctx.provide('uiWorkspace', {
    openSession: (target: unknown) => { navigation.push(['open', target]) },
  } as never)
  ctx.provide('conversation', {})
  ctx.provide('locale', new LocaleRuntime(ctx))
  await ctx.plugin(SlotRegistry).await()
  const collapseHeader = ctx.slots.register({
    name: 'root',
    children: { 'conversation.session.header.actions': { kind: 'list', scope: 'session' } },
  } as never, () => null)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  const entry = () => ctx.slots.entries('conversation.session.header.actions')
    .find(candidate => candidate.component === TeamAction)
  const actions = (): TeamActionInjected => {
    const injected = entry()!.inject!()
    const { openTeammate, openSubagent, selectMode } = injected
    if (typeof openTeammate !== 'function' || typeof openSubagent !== 'function' || typeof selectMode !== 'function') {
      throw new Error('Team header action lacks its injected callbacks')
    }
    return {
      openTeammate: openTeammate as TeamActionInjected['openTeammate'],
      openSubagent: openSubagent as TeamActionInjected['openSubagent'],
      selectMode: selectMode as TeamActionInjected['selectMode'],
    }
  }
  return {
    ctx,
    fiber,
    navigation,
    entry,
    actions,
    collapseHeader,
    select: (sessionId: SessionId) => { mainSessionId = sessionId },
  }
}

describe('ui-team browser plugin', () => {
  it('registers one disposable header action consuming the Team Remote namespace', async () => {
    const b = await bench()
    expect(inject).toEqual(['sessions', 'uiWorkspace', 'slots', 'locale', 'remote'])
    expect(b.entry()).toMatchObject({
      options: { id: 'agent-team', order: -20 },
      locale: 'agent-team',
    })
    const t = b.ctx.locale.bind('agent-team')
    expect(t('trigger')).toBe('Agent Team')

    expect(b.navigation).toEqual([])
    await b.actions().selectMode(SESSION, true)
    expect(b.navigation).toEqual([['mode', SESSION, true]])

    await b.fiber.dispose()
    expect(b.entry()).toBeUndefined()
    expect(t('empty')).toBe('empty')
  })

  it('opens a continuable teammate address without touching the parent catalog', async () => {
    const b = await bench()
    b.actions().openTeammate(SESSION, CHILD)
    expect(b.navigation).toEqual([
      ['open', { parentSessionId: SESSION, childSessionId: CHILD, mode: 'continuable' }],
    ])
  })

  it('routes teammate navigation from an addressed teammate conversation back through its Lead', async () => {
    const b = await bench({ addressed: true })
    b.actions().openTeammate(CHILD, CHILD)
    expect(b.navigation).toEqual([
      ['open', { parentSessionId: SESSION, childSessionId: CHILD, mode: 'continuable' }],
    ])
  })

  it('opens the root Lead and its direct subagent from an addressed grandchild', async () => {
    const b = await bench({ addressed: true, grandchild: true })
    b.actions().openTeammate(CHILD, SESSION)
    b.actions().openSubagent(CHILD, 'sibling' as SessionId, 'one-shot')
    expect(b.navigation).toEqual([
      ['open', SESSION],
      ['open', { parentSessionId: SESSION, childSessionId: 'sibling', mode: 'one-shot' }],
    ])
  })

  it('opens the Lead from an addressed teammate conversation', async () => {
    const b = await bench({ addressed: true })
    b.actions().openTeammate(CHILD, SESSION)
    expect(b.navigation).toEqual([['open', SESSION]])
  })

  it('does not open a teammate from a conversation outside the main view', async () => {
    const b = await bench()
    b.select('other-session' as SessionId)
    b.actions().openTeammate(SESSION, CHILD)
    expect(b.navigation).toEqual([])
  })

  it('opens an ordinary subagent with its own mode under the Lead address', async () => {
    const b = await bench()
    b.actions().openSubagent(SESSION, CHILD, 'one-shot')
    expect(b.navigation).toEqual([
      ['open', { parentSessionId: SESSION, childSessionId: CHILD, mode: 'one-shot' }],
    ])
  })

  it('routes subagent navigation from an addressed child conversation back through its Lead', async () => {
    const b = await bench({ addressed: true })
    b.actions().openSubagent(CHILD, 'sibling-child' as SessionId, 'continuable')
    expect(b.navigation).toEqual([
      ['open', { parentSessionId: SESSION, childSessionId: 'sibling-child', mode: 'continuable' }],
    ])
  })

  it('does not open a subagent from a conversation outside the main view', async () => {
    const b = await bench()
    b.select('other-session' as SessionId)
    b.actions().openSubagent(SESSION, CHILD, 'one-shot')
    expect(b.navigation).toEqual([])
  })

  it('re-registers after the conversation header slot is collapsed and declared again', async () => {
    const b = await bench()
    expect(b.entry()).toBeDefined()
    b.collapseHeader()
    expect(b.entry()).toBeUndefined()
    b.ctx.slots.register({
      name: 'root',
      children: { 'conversation.session.header.actions': { kind: 'list', scope: 'session' } },
    } as never, () => null)
    await Promise.resolve()
    expect(b.entry()).toBeDefined()
  })

  it('keeps the node half inert', () => {
    expect(() => { nodeApply() }).not.toThrow()
  })
})
