/** Test-owned typed header declaration; Renderer, locale, permission state and Gateway remain real. */
import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { PropsRenderSlots, ScopedStandardSourceBinding } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { renderSessionArea } from '@deepseek-ai/dsh-client-ui-session/src/client/session-provider.tsx'
import type { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { ClientAccessState } from '@deepseek-ai/dsh-api-remote-access/src/client/state.ts'

function Header({ renderSlot }: PropsRenderSlots<'conversation.session.header.utilities'>) {
  return <main aria-label="Environment fixture"><header>{renderSlot('conversation.session.header.utilities', {})}</header></main>
}

/** Bind one exact real Host Agent without creating an unrelated conversation or reading a global selection. */
export function headerFixture(host: Context, agent: Agent, access: ClientAccessState): Plugin {
  return { inject: ['slots'], apply(ctx: Context) {
    const slots: SlotRegistry | undefined = ctx.get('slots')
    if (slots === undefined) throw new Error('Header fixture requires the real Slot registry')
    const projection = createSnapshotStore(host.sessionProjections.stateOf(agent.session, 'toolEnvironment'))
    const session = createSnapshotStore({ running: false, subagent: null, removed: false, openState: 'open' })
    const scoped = ctx.extend()
    const binding: ScopedStandardSourceBinding = { key: agent.id, ctx: scoped, hooks: { session },
      keyedHooks: { projection: key => key === 'toolEnvironment' ? projection : undefined,
        access: action => typeof action === 'string' ? access.resource('session', agent.id, action) : undefined },
      props: { sessionId: agent.id } }
    const current = { getSnapshot: () => binding, subscribe: () => () => {} }
    slots.installScope('session', { current, bindingSource: () => current, renderArea: renderSessionArea })
    slots.provideRoot({ keyedHooks: { remoteAccess: action => typeof action === 'string' ? access.global(action) : undefined } })
    ctx.effect(() => host.on('session/event', (changed) => {
      if (changed.id === agent.id) projection.set(host.sessionProjections.stateOf(agent.session, 'toolEnvironment'))
    }))
    slots.register({ name: 'root', children: { 'conversation.session.header.utilities': { kind: 'list', scope: 'session' } } }, Header)
  } }
}
