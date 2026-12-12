/** Source-safe Agent Teams browser registration. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-agent-team/remote'
import type { TypertRemoteContribution } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-workspace/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import { SharedTasks, TeamAction, type TeamActionInjected, type TeamSubagentMode } from './TeamAction.tsx'
import { TeamJobs, type TeamJobsInjected } from './TeamJobs.tsx'
import { en, NS, zh, type TeamKey } from './locales.ts'
import { teamRoot } from './team-root.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface SlotMap {
    /** Background jobs visible to the conversation displaying the open Team panel. */
    'conversation.agent-team.jobs': { kind: 'single'; scope: 'session' }
    /** Optional project board viewer in the displayed conversation’s workspace. */
    'conversation.agent-team.project-boards': { kind: 'single'; scope: 'session' }
  }

  interface LocaleNamespaceMap {
    /** Agent Teams panel copy. */
    'agent-team': TeamKey
  }
}

/** Required browser services for navigation, slots, and localized copy. */
export const inject = ['sessions', 'uiWorkspace', 'slots', 'locale', 'remote']

/**
 * Register the Team action and its dictionaries. The jobs contribution follows
 * the client jobs service lifetime independently of the Team projections.
 * @param ctx - Client Context carrying the injected navigation, locale, slot, and Session services.
 */
export function registerAgentTeamUi(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'client-ui-agent-team: dictionaries')
  const sessions = ctx.sessions
  const leadSessionId = (sessionId: SessionId): SessionId | undefined => {
    const address = sessions.binding(sessionId)?.session.getSnapshot().subagent?.address
    return teamRoot(sessions.list.getSnapshot(), address?.parentSessionId ?? sessionId)
  }

  const actions: TeamActionInjected = {
    async selectMode(sessionId: SessionId, enabled: boolean): Promise<void> {
      if ((sessions.retainInfo(sessionId).getSnapshot().retainedBy.mainView ?? 0) === 0) return
      if (leadSessionId(sessionId) !== sessionId) return
      const result = await ctx.remote.agentTeams.setEnabled(sessionId, enabled)
      if (!result.ok) throw result.error
    },
    openTeammate(sessionId: SessionId, childSessionId: SessionId): void {
      const parentSessionId = leadSessionId(sessionId)
      if ((sessions.retainInfo(sessionId).getSnapshot().retainedBy.mainView ?? 0) === 0) return
      if (parentSessionId === undefined) return
      if (childSessionId === parentSessionId) {
        ctx.uiWorkspace.openSession(parentSessionId)
        return
      }
      ctx.uiWorkspace.openSession({
        parentSessionId,
        childSessionId,
        mode: 'continuable',
      })
    },
    openSubagent(sessionId: SessionId, childSessionId: SessionId, mode: TeamSubagentMode): void {
      if ((sessions.retainInfo(sessionId).getSnapshot().retainedBy.mainView ?? 0) === 0) return
      // An ordinary child keeps the mode its catalog entry records: a one-shot
      // expert opens as read-only history, never as a continuable teammate.
      const parentSessionId = leadSessionId(sessionId)
      if (parentSessionId === undefined) return
      ctx.uiWorkspace.openSession({
        parentSessionId,
        childSessionId,
        mode,
      })
    },
  }

  ctx.slots.inject(
    'conversation.session.header.actions',
    () => ctx.slots.register({
      name: 'conversation.session.header.actions',
      id: 'agent-team',
      children: {
        'conversation.agent-team.jobs': { kind: 'single', scope: 'session' },
        'conversation.agent-team.project-boards': { kind: 'single', scope: 'session' },
      },
      order: -20,
      locale: NS,
      inject: () => actions,
    }, TeamAction),
  )
  const t = ctx.locale.bind(NS)
  ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
    name: 'conversation.session.panel.section', id: 'shared-team-tasks', order: 200,
    label: () => t('tasks'), locale: NS,
  }, SharedTasks))
  ctx.inject(['jobs'], (scope) => {
    const jobs = scope.jobs
    scope.slots.inject('conversation.agent-team.jobs', () => scope.slots.register({
      name: 'conversation.agent-team.jobs',
      locale: NS,
      inject: (): TeamJobsInjected => ({ hooks: { jobs: jobs.state }, watchRows: id => jobs.watchRows(id) }),
    }, TeamJobs))
  })
}

/**
 * Mount the generated Team Remote and its browser controls as one owned contribution.
 * @param ctx - browser context with the declared injection services.
 * @param contribution - generated Team Remote definitions.
 * @returns the disposer for controls followed by their Remote contribution.
 */
export async function mountAgentTeamUi(ctx: ClientContext, contribution: TypertRemoteContribution): Promise<() => Promise<void>> {
  const disposeRemote = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['remote.agentTeams'], registerAgentTeamUi)
  try {
    await ui
  } catch (error) {
    await ui.dispose()
    await disposeRemote()
    throw error
  }
  return async () => { await ui.dispose(); await disposeRemote() }
}
