/** Browser-safe aliases for the current Forge read result and structured panel failures. */
export type { ForgeSnapshot } from '@deepseek-ai/dsh-experimental-forge'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The caller is not the local Host owner. */
    'forgePanel/owner-required': Record<never, never>
    /** The requested Session has no live Agent; this panel never resumes or creates one. */
    'forgePanel/session-unavailable': { readonly sessionId: import('@deepseek-ai/dsh-session/types').SessionId }
    /** A read failed without changing code-host or checkout state; code identifies a provider refusal when available. */
    'forgePanel/read-failed': { readonly code: string }
  }
}
