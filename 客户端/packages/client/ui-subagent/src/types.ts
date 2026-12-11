/** Type-only delegation annotation shared by local child and background-job views. */
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'

/** Exact local identifiers; annotations neither establish identity nor grant Team membership. */
export interface DelegationIdentityProps {
  readonly parentSessionId: SessionId
  readonly childSessionId?: SessionId
  readonly jobId?: JobId
}

/** Provider-owned identity states; source metadata is displayed verbatim. */
export type DelegationIdentityKey = 'loading' | 'failed' | 'unknown' | 'unnamed'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Optional delegation annotation copy, supplied by its provider. */
    'delegation-identity': DelegationIdentityKey
  }
  interface SlotFactoryMap {
    /** Optional identity annotation; an absent definition renders nothing. */
    'delegation.identity': {
      scope: 'session'
      props: DelegationIdentityProps
      locale: 'delegation-identity'
    }
  }
}
