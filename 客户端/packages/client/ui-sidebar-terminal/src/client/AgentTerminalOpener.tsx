/** Session-header feedback for the renderer-owned terminal roster observation. */
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { TerminalRosterState } from '@deepseek-ai/dsh-api-terminal-controller/client'
import type { HostObservable, InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from './locales.ts'

/** Only the framework subscribes; complete-roster reconciliation belongs to plugin registration. */
export interface AgentTerminalOpenerInjected {
  readonly hooks: { readonly roster: HostObservable<TerminalRosterState> }
  /** Retry the current Session's failed metadata observation. */
  readonly retry: () => void
}

/**
 * Observe the displayed Session and report discovery failures without owning business state.
 * @param props - framework-bound roster source, retry command and localized copy.
 * @returns a retry control while observation is unavailable, otherwise no header content.
 */
export function AgentTerminalOpener({ useRoster, retry, t }: PropsRuntime<'conversation.session.header.actions'>
  & PropsLocale<'sidebarTerminal'> & InjectFace<AgentTerminalOpenerInjected>): ReactNode {
  const state = useRoster(value => value)
  if (state.phase === 'live' || state.phase === 'pending') return null
  return <Button variant="ghost" size="sm" title={t(state.phase === 'disconnected' ? 'rosterDisconnected' : 'rosterFailed')} onClick={retry}>
    {t('retryRoster')}
  </Button>
}
