/** Page-local plugin synchronization feedback for the Plugins panel. */
import type { ReactNode } from 'react'
import type { ClientEntryState } from '@deepseek-ai/dsh-client-modules/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import type { InjectFace } from '@deepseek-ai/dsh-client-ui-slots'
import type { Translate } from './presentation.ts'
import css from './PluginManagerPage.module.css'

/** Observable and action owned by the current page's module loader. */
export interface ClientSyncFace {
  readonly hooks: { readonly clientSync: ObservableSnapshot<ClientEntryState> }
  /** Retry the current page's desired plugin graph. */
  readonly retryClient: () => void
}

/**
 * Report synchronization progress and name the failed client entries.
 * @param props - Renderer-bound loader state, retry action, and localized copy.
 * @returns Feedback while the page is syncing or has a failure to retry.
 */
export function ClientSyncNotice({ useClientSync, retryClient, t }: InjectFace<ClientSyncFace> & { readonly t: Translate }): ReactNode {
  const { syncing, failures } = useClientSync(snapshot => snapshot)
  return (
    <>
      {syncing ? <p className={`${css.status} ${css.statusWithDot}`} role="status"><StateDot state="ongoing" />{t('clientSyncing')}</p> : null}
      {failures.length === 0 ? null : (
        <div className={`${css.failure} ${css.clientSyncFailure}`}>
          <p className={css.statusWithDot} role="alert"><StateDot state="error" />{t('clientSyncFailed')}</p>
          <Button variant="outline" size="sm" disabled={syncing} onClick={retryClient}>{t('clientSyncRetry')}</Button>
          <ul className={css.clientSyncFailures}>
            {failures.map(failure => <li key={failure.id}><code>{failure.id}</code> {failure.message}</li>)}
          </ul>
        </div>
      )}
    </>
  )
}
