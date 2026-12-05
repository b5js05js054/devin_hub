/** Request admission and root-owned accounting for opt-in shared Agent budgets.
 * @module @deepseek-ai/dsh-subagent/shared-budget
 */
import type { Context } from '@deepseek-ai/cordis'
import type { Agent, AgentOptions } from '@deepseek-ai/dsh-agent'
import { isAgentLoopRequest, LlmError } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { z } from 'zod'
import { SubagentError } from './error.ts'
import type { SubagentBudgetAccount as BudgetAccount } from './projection-types.ts'

/** Limits shared by a root Agent and its local children. */
export interface SharedBudgetConfig {
  /** Maximum admitted model requests, including retried attempts. */
  maxRequests?: number
  /** Maximum simultaneous model requests or reserved child first calls. */
  maxConcurrentRequests?: number
  /** Maximum exact provider tokens across requests. */
  maxTokens?: number
  /** Wall time from the first budgeted operation, including time spent offline. */
  maxElapsedMs?: number
}

const count = z.number().int().nonnegative()
const accountSchema = z.object({
  startedAt: count, requests: count, knownTokens: count, unknownRequests: count, pendingRequests: count, reservedTokens: count,
})

declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Full cumulative shared account after an admission, settlement or refusal. Log-only on the root Session. */
    'subagent/budget': {
      readonly actor: SessionId
      readonly action: 'opened' | 'request' | 'settled' | 'denied'
      /** Exact adapter total for a settled request, or null for missing or incomplete usage. */
      readonly totalTokens?: number | null
      readonly reason?: string
      readonly account: BudgetAccount
    }
  }
}

interface BudgetProjection {
  readonly inherited: number
  readonly account: BudgetAccount | null
  readonly lastReason?: string | undefined
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    subagentBudget: BudgetProjection
  }
}

/** Root budget snapshots exclude records copied into a fork's inherited prefix. */
export const sharedBudgetProjection = {
  key: 'subagentBudget', stateVersion: 1,
  stateSchema: z.object({ inherited: count, account: accountSchema.nullable(), lastReason: z.string().optional() }),
  init: (_header, inherited) => ({ inherited, account: null }),
  wire: {
    viewSchema: accountSchema.extend({ lastReason: z.string().optional() }).nullable(),
    view: state => state.account === null || state.lastReason === undefined
      ? state.account : { ...state.account, lastReason: state.lastReason },
  },
  apply: (state, event) => {
    if (event.seq < state.inherited) return state
    if (event.type === 'subagent/budget') {
      return { ...state, account: accountSchema.parse(event.data.account), ...(event.data.reason && { lastReason: event.data.reason }) }
    }
    const account = state.account
    if (event.type === 'session/end-seed' && account !== null && account.pendingRequests > 0) {
      return { ...state, account: {
        ...account, unknownRequests: account.unknownRequests + account.pendingRequests, pendingRequests: 0, reservedTokens: 0,
      } }
    }
    return state
  },
} satisfies ProjectionDefinition<'subagentBudget', BudgetProjection>

/** Host-owned budget policy shared by model dispatch and child materialization. */
export class SharedBudget {
  private readonly firstCalls = new WeakMap<Session, Map<SessionId, number>>()
  private readonly clocks = new Map<Session, { controller: AbortController; timer: NodeJS.Timeout }>()
  private readonly stops = new WeakMap<Session, string>()

  constructor(private readonly ctx: Context, private readonly config: SharedBudgetConfig) {
    ctx.on('llm/stream', (request, next) => this.stream(request, next), { prepend: true, global: true })
    ctx.on('agent/disposed', ({ agent }) => { this.disarm(agent.session) })
    ctx.effect(() => () => { for (const session of this.clocks.keys()) this.disarm(session) }, 'subagents.budgetDeadlines()')
    ctx.on('subagent/result', async (info, next) => {
      const result = await next()
      const reason = info.session && this.stops.get(info.session)
      if (!reason || (result.stopReason !== 'error' && result.stopReason !== 'aborted')) return result
      return { ...result, diagnostic: [result.diagnostic, reason].filter(Boolean).join('\n') }
    })
  }

  private disarm(root: Session): void {
    const clock = this.clocks.get(root)
    if (clock === undefined) return
    clearTimeout(clock.timer)
    this.clocks.delete(root)
  }

  private arm(root: Session, duration: number, startedAt: number): AbortSignal {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      const reason = 'SHARED_BUDGET_TIME'
      try {
        root.append('subagent/budget', { actor: root.id, action: 'denied', reason, account: this.account(root) })
      } catch (error) {
        this.ctx.logger.warn('subagent: could not record shared budget expiry for %s: %o', root.id, error)
      }
      controller.abort(new SubagentError('The shared wall-time budget expired.', reason))
      for (const agent of this.ctx.agents.list()) {
        if (!this.belongsTo(agent, root)) continue
        this.stops.set(agent.session, reason)
        agent.cancel({ kind: 'hook', reason })
      }
    }, Math.max(0, duration - (Date.now() - startedAt)))
    timer.unref()
    this.clocks.set(root, { timer, controller })
    return controller.signal
  }

  private belongsTo(agent: Agent, root: Session): boolean {
    try { return this.root(agent) === root } catch (error) {
      if (error instanceof SubagentError && error.code === 'SHARED_BUDGET_ROOT') return false
      throw error
    }
  }

  private root(agent: Agent): Session {
    const seen = new Set<SessionId>()
    let owner = agent
    while (owner.session.header.origin === 'subagent') {
      const parentId = owner.session.header.parentSession
      const parent = parentId === undefined ? undefined : this.ctx.agents.get(parentId)
      if (parent === undefined || seen.has(parent.id) || !this.ctx.agents.isOwnedBy(owner.id, parent)) {
        throw new SubagentError('Shared budget requires the live root and parent chain. Reopen the root session.', 'SHARED_BUDGET_ROOT')
      }
      seen.add(owner.id)
      owner = parent
    }
    return owner.session
  }

  private account(root: Session): BudgetAccount {
    const folded = this.ctx.get('sessionProjections')?.stateOf(root, 'subagentBudget')
    if (folded === undefined) throw new SubagentError('Shared budget accounting requires Session projections.', 'SHARED_BUDGET_UNAVAILABLE')
    return folded.account ?? {
      startedAt: Date.now(), requests: 0, knownTokens: 0, unknownRequests: 0, pendingRequests: 0, reservedTokens: 0,
    }
  }

  private deny(root: Session, actor: SessionId, account: BudgetAccount, code: string, message: string): never {
    root.append('subagent/budget', { actor, action: 'denied', reason: code, account })
    throw new SubagentError(message, code)
  }

  private deadline(root: Session, actor: SessionId, account: BudgetAccount, duration: number): AbortSignal {
    const clock = this.clocks.get(root)
    if (Date.now() - account.startedAt >= duration || clock?.controller.signal.aborted) {
      this.deny(root, actor, account, 'SHARED_BUDGET_TIME', 'The shared wall-time budget expired.')
    }
    if (clock !== undefined) return clock.controller.signal
    root.append('subagent/budget', { actor, action: 'opened', account })
    return this.arm(root, duration, account.startedAt)
  }

  /** Bound provider preparation, restoration and initial inbox admission to the tree deadline.
   * @param parent - live parent authorizing creation or restoration.
   * @param child - addressed local child.
   * @param signal - caller's cancellation before publication.
   * @returns the signal to pass through the entire startup.
   */
  startupSignal(parent: Agent, child: SessionId, signal: AbortSignal): AbortSignal {
    signal.throwIfAborted()
    if (this.config.maxElapsedMs === undefined) return signal
    const root = this.root(parent)
    const deadline = this.deadline(root, child, this.account(root), this.config.maxElapsedMs)
    return AbortSignal.any([signal, deadline])
  }

  private admit(root: Session, actor: SessionId, reservation = 1): BudgetAccount {
    const account = this.account(root)
    if (this.config.maxElapsedMs !== undefined) this.deadline(root, actor, account, this.config.maxElapsedMs)
    const holds = this.firstCalls.get(root)
    const heldByOthers = (holds?.size ?? 0) - (holds?.has(actor) ? 1 : 0)
    if (this.config.maxConcurrentRequests !== undefined && account.pendingRequests + heldByOthers >= this.config.maxConcurrentRequests) {
      this.deny(root, actor, account, 'SHARED_BUDGET_CONCURRENCY', 'The shared model concurrency limit is full. Wait for an active request to finish.')
    }
    if (this.config.maxRequests !== undefined && account.requests + heldByOthers >= this.config.maxRequests) {
      this.deny(root, actor, account, 'SHARED_BUDGET_REQUESTS', 'Shared request budget exhausted. Stop requesting model work for this session tree.')
    }
    if (this.config.maxTokens !== undefined) {
      if (account.unknownRequests > 0) {
        this.deny(root, actor, account, 'SHARED_BUDGET_UNKNOWN_USAGE', 'A provider request has unknown token usage. Further token-budgeted work was refused.')
      }
      let available = this.config.maxTokens - account.knownTokens - account.reservedTokens
      if (holds !== undefined) {
        for (const [child, tokens] of holds) {
          if (child !== actor) available -= tokens
        }
      }
      if (reservation > available) {
        this.deny(root, actor, account, 'SHARED_BUDGET_TOKENS', 'The remaining shared token budget cannot cover this model request.')
      }
    }
    return account
  }

  /** Refuse unavailable capacity before the manager creates or restores a child.
   * @param parent - exact live parent authorizing the activation.
   * @param child - identity reserved for this activation.
   * @param options - requested local child's resolved route, absent for an external provider.
   * @param signal - aborts materialization and route lookup.
   * @returns an idempotent release for unused first-call capacity.
   */
  async reserveChild(
    parent: Agent, child: SessionId, options: AgentOptions | undefined, signal: AbortSignal,
  ): Promise<() => void> {
    const root = this.root(parent)
    const account = this.admit(root, child)
    if (options === undefined) {
      this.deny(root, child, account, 'SHARED_BUDGET_EXTERNAL', 'This provider executes outside the shared model budget. Choose a local provider.')
    }
    let tokens = 0
    if (this.config.maxTokens !== undefined) {
      const llm = this.ctx.get('llm')
      const info = llm && options.provider && options.model
        ? await llm.resolveModelInfo(options.provider, options.model, signal) : undefined
      signal.throwIfAborted()
      if (!info?.context) {
        this.deny(root, child, this.account(root), 'SHARED_BUDGET_UNBOUNDED', 'The child route has no declared context window.')
      }
      tokens = info.context.contextWindow
      this.admit(root, child, tokens)
    }
    let holds = this.firstCalls.get(root)
    if (holds === undefined) {
      holds = new Map()
      this.firstCalls.set(root, holds)
    }
    holds.set(child, tokens)
    return () => { holds.delete(child) }
  }

  private async * stream(request: GenerateOptions, next: () => AsyncIterable<StreamChunk>): AsyncGenerator<StreamChunk> {
    const initiator = this.ctx.agents.currentInitiator()
    const agent = request.sessionId === undefined ? initiator : this.ctx.agents.get(request.sessionId)
    if (agent === undefined || (initiator !== undefined && agent !== initiator)) {
      if (request.sessionId !== undefined || initiator !== undefined) {
        throw new LlmError('Shared budget requires a matching live Session and initiating Agent.', 'SHARED_BUDGET_ROOT')
      }
      yield* next()
      return
    }
    try {
      this.stops.delete(agent.session)
      yield* this.meter(agent, request, next)
    } catch (error) {
      if (error instanceof SubagentError) {
        this.stops.set(agent.session, error.code)
        throw new LlmError(error.message, error.code, { cause: error })
      }
      throw error
    }
  }

  private async * meter(agent: Agent, request: GenerateOptions, next: () => AsyncIterable<StreamChunk>): AsyncGenerator<StreamChunk> {
    request.signal?.throwIfAborted()
    const root = this.root(agent)
    if (this.config.maxElapsedMs !== undefined && !isAgentLoopRequest(request)) {
      this.deny(root, agent.id, this.account(root), 'SHARED_BUDGET_UNBOUNDED', 'A shared wall-time budget requires a request cancellable by the Agent.')
    }
    let reserve = 0
    if (this.config.maxTokens !== undefined) {
      const route = agent.session.requestContext()
      if (!isAgentLoopRequest(request) || route?.provider !== request.provider
        || route.model !== request.model || route.contextWindow === undefined) {
        this.deny(root, agent.id, this.account(root), 'SHARED_BUDGET_UNBOUNDED', 'This route has no bound combined input/output window. The token-budgeted request was refused.')
      }
      reserve = route.contextWindow
    }
    const account = this.admit(root, agent.id, reserve)
    const sessions = this.ctx.get('sessions')
    if (sessions === undefined) throw new SubagentError('Shared budget requires the Session store.', 'SHARED_BUDGET_UNAVAILABLE')
    root.append('subagent/budget', { actor: agent.id, action: 'request', account: {
      ...account, requests: account.requests + 1,
      reservedTokens: account.reservedTokens + reserve, pendingRequests: account.pendingRequests + 1,
    } })
    this.firstCalls.get(root)?.delete(agent.id)
    let total: number | null = null
    let dispatched = false
    try {
      try {
        await sessions.flush(root)
      } catch (error) {
        throw new SubagentError('The shared budget checkpoint could not be saved. Model dispatch was refused.', 'SHARED_BUDGET_CHECKPOINT', { cause: error })
      }
      request.signal?.throwIfAborted()
      dispatched = true
      for await (const chunk of next()) {
        if (chunk.type === 'usage') {
          const value = chunk.usage.totalTokens
          total = value !== undefined && Number.isSafeInteger(value) && value >= 0 ? value : null
        }
        yield chunk
      }
    } finally {
      const current = this.account(root)
      root.append('subagent/budget', {
        actor: agent.id, action: dispatched ? 'settled' : 'denied',
        ...(dispatched ? { totalTokens: total } : { reason: request.signal?.aborted ? 'CANCELLED' : 'SHARED_BUDGET_CHECKPOINT' }),
        account: {
          ...current, requests: dispatched ? current.requests : current.requests - 1,
          knownTokens: current.knownTokens + (total ?? 0),
          unknownRequests: current.unknownRequests + (dispatched && total === null ? 1 : 0),
          reservedTokens: current.reservedTokens - reserve, pendingRequests: current.pendingRequests - 1,
        },
      })
    }
  }
}
