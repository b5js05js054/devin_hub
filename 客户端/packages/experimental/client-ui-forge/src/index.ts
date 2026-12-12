/** Optional owner-only Forge reads under an existing Session's execution policy. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-experimental-forge'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ForgeSnapshot } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Owner-only code review operations; mounting performs no CLI command. */
    forgePanel: ForgePanel
  }
}

/** The optional Host panel owns authorization and uses the existing Forge registry for reads. */
export default class ForgePanel extends TypertRemoteService {
  static inject = ['agents', 'forge']

  /** @param ctx - Host services provided by the explicitly enabled composition. */
  constructor(ctx: Context) { super(ctx, 'forgePanel') }

  /**
   * Read a PR or MR without logging in, posting, creating an Agent or changing a checkout.
   * @param sessionId - exact existing Session whose live Agent selects execution policy and directory.
   * @param url - change-request URL served by a currently mounted provider.
   * @param signal - invocation cancellation passed unchanged to Forge.
   * @returns head-verified status, checks, diff and untrusted discussion text.
   * @throws {RemoteError} for a non-owner, absent live Agent or failed provider read.
   */
  @Remote({ resources: { session: (sessionId: SessionId) => sessionId } })
  async read(sessionId: SessionId, url: string, signal: AbortSignal): Promise<ForgeSnapshot> {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner')
      throw new RemoteError('forgePanel/owner-required', 'Only the Host owner may read code-host data.', {})
    const agent = this.ctx.agents.get(sessionId)
    if (agent === undefined)
      throw new RemoteError('forgePanel/session-unavailable', 'Open the Session before reading its code review.', { sessionId })
    try { return await this.ctx.forge.read(agent, url, signal) } catch (error) {
      const code = error instanceof Error && 'code' in error && typeof error.code === 'string' ? error.code : 'FORGE_READ_FAILED'
      throw new RemoteError('forgePanel/read-failed', 'Code review could not be read. Check the provider and refresh explicitly.',
        { code }, { cause: error })
    }
  }
}
