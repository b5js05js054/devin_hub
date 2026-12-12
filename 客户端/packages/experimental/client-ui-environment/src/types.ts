/** Browser-safe DTOs for explicit per-Session execution-environment selection. */
import type { EnvironmentInfo } from '@deepseek-ai/dsh-experimental-environment/types'
import type { ToolEnvironmentSelection } from '@deepseek-ai/dsh-experimental-tool-environment/types'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/** Public registered-host metadata; connection settings and providers never cross the wire. */
export type EnvironmentHost = EnvironmentInfo

/** Canonical selection returned by the existing tool-environment owner. */
export type EnvironmentSelection = ToolEnvironmentSelection

/** Explicit user draft; cwd may be relative to the selected host's own default directory. */
export interface EnvironmentSelectionRequest {
  readonly host: string
  readonly cwd: string
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** Registered hosts and Session directories are visible only to the authenticated Host owner. */
    'environmentOption/owner-only': Record<string, never>
    /** The named Session has no live ordinary Agent; this UI never resumes or creates one. */
    'environmentOption/session-unavailable': { readonly sessionId: SessionId }
    /** Directory validation or a malformed recorded selection refused the request; no new selection committed. */
    'environmentOption/refused': { readonly reason: string }
    /** A provider or selection owner is unavailable; refresh before trying another selection. */
    'environmentOption/unavailable': Record<string, never>
  }
}
