/** Owner-only execution-environment Remote; registry and durable selection stay with their existing owners. */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-experimental-environment'
import type {} from '@deepseek-ai/dsh-experimental-tool-environment'
import { HarnessError } from '@deepseek-ai/dsh-llm'
import { principalOf, Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { z } from 'zod'
import type { EnvironmentHost, EnvironmentSelection, EnvironmentSelectionRequest } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Available only while the optional environment-selector Host plugin is active. */
    environmentOption: EnvironmentOptionService
  }
}

const selectionRequest = z.object({
  host: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u),
  cwd: z.string().refine(value => value.trim().length > 0),
}).strict()

/** Owns Remote access and cancellation, but no second host registry or selection state. */
export class EnvironmentOptionService extends TypertRemoteService {
  static inject = ['agents', 'environments', 'toolEnvironments']

  private readonly lifetime = new AbortController()
  private readonly operations = new Set<Promise<EnvironmentSelection>>()

  /** @param ctx - Host context providing the live Agent, environment registry and selection owner. */
  constructor(ctx: Context) {
    super(ctx, 'environmentOption')
    ctx.effect(() => async () => {
      this.lifetime.abort(new Error('Environment selector unloaded'))
      await Promise.allSettled(this.operations)
    }, 'environment-selector.operations')
  }

  /**
   * List metadata without opening providers or changing a Session.
   * @param signal - request cancellation.
   * @returns registered local and SSH labels, ids and kinds in registration order.
   */
  @Remote
  list(signal: AbortSignal): readonly EnvironmentHost[] {
    this.checkOwner()
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    return this.ctx.environments.list()
  }

  /**
   * Read the current selection without opening a provider or starting a cold Session.
   * @param sessionId - exact live ordinary conversation.
   * @param signal - request cancellation.
   * @returns the recorded canonical selection, or the existing local Session directory when unset.
   */
  @Remote({ resources: { session: sessionId => sessionId } })
  current(sessionId: SessionId, signal: AbortSignal): EnvironmentSelection {
    this.checkOwner()
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    const agent = this.agent(sessionId)
    try { return this.ctx.toolEnvironments.selectionOf(agent.session) } catch (error) {
      throw this.failure(error)
    }
  }

  /**
   * Validate and commit one explicit user selection through the existing selection owner.
   * @param sessionId - exact live ordinary conversation, never a resumed or created replacement.
   * @param selection - host identity and a nonempty directory in that host's path syntax.
   * @param signal - cancellation before the existing owner's commit point.
   * @returns canonical host and directory; a refusal leaves the previous selection unchanged.
   */
  @Remote({ resources: { session: sessionId => sessionId } })
  async setSelection(sessionId: SessionId, selection: EnvironmentSelectionRequest, signal: AbortSignal): Promise<EnvironmentSelection> {
    this.checkOwner()
    const control = AbortSignal.any([signal, this.lifetime.signal])
    control.throwIfAborted()
    const parsed = selectionRequest.safeParse(selection)
    if (!parsed.success) {
      throw new RemoteError('environmentOption/refused', 'Choose a registered host and enter a working directory.', { reason: 'invalid-input' })
    }
    const agent = this.agent(sessionId)
    const operation = this.ctx.toolEnvironments.set(agent, parsed.data, control)
    this.operations.add(operation)
    try { return await operation } catch (error) {
      if (control.aborted) throw control.reason
      throw this.failure(error)
    } finally { this.operations.delete(operation) }
  }

  private checkOwner(): void {
    if (principalOf(this.ctx.invocation) !== undefined) {
      throw new RemoteError('environmentOption/owner-only', 'Only the Host owner may read or select execution environments.', {})
    }
  }

  private agent(sessionId: SessionId): Agent {
    const agent = this.ctx.agents.get(sessionId)
    const parentId = agent?.session.header.parentSession
    const parent = parentId === undefined ? undefined : this.ctx.agents.get(parentId)
    if (agent === undefined || agent.session.header.origin === 'subagent'
      || (parent !== undefined && this.ctx.agents.isOwnedBy(sessionId, parent))) {
      throw new RemoteError('environmentOption/session-unavailable', 'Open the main conversation before selecting its execution environment.', { sessionId })
    }
    return agent
  }

  private failure(error: unknown): RemoteError {
    if (error instanceof HarnessError
      && (error.code === 'ENVIRONMENT_DIRECTORY_INVALID' || error.code === 'HOST_SELECTION_INVALID')) {
      return new RemoteError('environmentOption/refused', 'The directory or recorded selection is invalid. Choose a valid directory and confirm again.',
        { reason: error.code }, { cause: error })
    }
    return new RemoteError('environmentOption/unavailable', 'The execution environment is unavailable. Reload the selection before trying again.', {}, { cause: error })
  }
}

export default EnvironmentOptionService
