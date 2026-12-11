/** Provider-owned expert identity API; does not extend Session persistence or formal team membership. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import type { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { DomainSpec } from '@deepseek-ai/dsh-storage-domain'
import type { ZodType } from 'zod'
import type {} from '@deepseek-ai/dsh-client-ui-slots'

/** Immutable resolved definition paired with the concrete child receipt. */
export interface ExpertIdentityEntry {
  /** Actual calling Session, never a label or inferred workspace. */
  readonly parentId: SessionId
  /** Exact receipt childId, or the legacy receipt id. */
  readonly childId: SessionId
  /** Resolved source ID; file experts use .file-layer. */
  readonly source: string
  /** Resolved source-relative file or file-layer filename. */
  readonly file: string
  /** Resolved name, or null when the definition has none. */
  readonly name: string | null
  /** Resolved title, or null when the definition has none. */
  readonly title: string | null
  /** File layer when supplied by the resolver; absent for roster definitions. */
  readonly layer?: string
  /** Actual resolved file path when supplied; absent for roster definitions. */
  readonly path?: string
  /** Creating tool call, omitted only when the host supplies none. */
  readonly callId?: ToolCallId
  /** Root tool call, omitted only when the host supplies none. */
  readonly rootCallId?: ToolCallId
  /** Registry-issued background job; absent for direct execution. */
  readonly jobId?: JobId
}

/** Complete authorized entries for one actual parent; not a delta. */
export interface ExpertIdentitySnapshot {
  readonly entries: readonly ExpertIdentityEntry[]
}

/** Plugin-owned strict durable entry validator. */
export const expertIdentityEntrySchema: ZodType<ExpertIdentityEntry>
/** Independent authoritative domain version; unsupported versions reject without modification. */
export const expertIdentityDomainSpec: DomainSpec

/** One root service owns writes and read-only Remote publication. */
export class ExpertIdentityService extends TypertRemoteService {
  constructor(ctx: Context)
  /**
   * Bind the resolved identity once; equal retries do not write, conflicts reject.
   * @param entry - exact creation snapshot with issued IDs.
   * @returns completion after the durable commit.
   */
  bind(entry: ExpertIdentityEntry): Promise<void>
  /**
   * Read only when both resources remain allowed and actual Session association matches.
   * @param childSessionId - exact concrete child identity.
   * @param signal - call cancellation.
   * @returns the saved entry, or null for unknown/missing/replaced Sessions.
   */
  read(childSessionId: SessionId, signal: AbortSignal): Promise<ExpertIdentityEntry | null>
  /**
   * Subscribe to an initial complete allowed snapshot and subsequent commit snapshots.
   * @param parentSessionId - actual direct parent identity.
   * @param signal - disconnect cancellation; unload also terminates the stream.
   * @returns one generation of complete snapshots.
   */
  watch(parentSessionId: SessionId, signal: AbortSignal): AsyncGenerator<ExpertIdentitySnapshot>
}

declare module '@deepseek-ai/cordis' {
  interface Context { expertIdentity: ExpertIdentityService }
}

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { 'expert-identity': ExpertIdentitySnapshot }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'expert-identity/access-denied': Record<string, never>
    'expert-identity/unavailable': Record<string, never>
    'expert-identity/association': { readonly childId: SessionId }
    'expert-identity/conflict': { readonly childId: SessionId }
  }
}

export default ExpertIdentityService
