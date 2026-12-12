/** Logged optional action cards; executors run only for an authorized explicit action. */
import { Service, type Context, FiberState } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-sandbox-policy'
import { actionCardProjection } from './projection.ts'
import type { ActionCardDecision, ActionCardFields, ActionCardId, ActionCardProposal, ActionCardResult, ActionCardView } from './types.ts'
export type * from './types.ts'

/** A kind validates its own JSON and owns all non-dismiss behavior and rollback. */
export interface ActionCardKind {
  readonly action: string
  readonly validate: (details: ActionCardFields) => ActionCardFields | undefined
  readonly verbs: Readonly<Record<string, { readonly global?: boolean; readonly writes?: boolean }>>
  readonly act: (agent: Agent, proposal: ActionCardProposal, verb: string, payload?: ActionCardFields) => Promise<ActionCardResult>
}

declare module '@deepseek-ai/cordis' { interface Context { actionCards: ActionCards } }

/** Own proposals, decisions and the per-card serialized explicit-action lifecycle. */
export default class ActionCards extends TypertRemoteService {
  static inject = ['agents', 'sessionProjections', 'remoteAccess']
  private readonly kinds = new Map<string, ActionCardKind>()
  private readonly operations = new Map<string, Promise<ActionCardResult>>()
  private closing = false
  constructor(ctx: Context) { super(ctx, 'actionCards') }
  protected [Service.init](): void {
    this.ctx.sessionProjections.register(actionCardProjection)
    this.ctx.effect(() => async () => { this.closing = true; await Promise.allSettled(this.operations.values()) }, 'action-cards: drain actions')
  }

  /** @param kind - kind-owned validator and executor. @returns disposer; unloading makes its cards dismiss-only. */
  register(kind: ActionCardKind): () => void {
    const dispose = this.ctx.effect(() => {
      if (this.kinds.has(kind.action)) throw new Error(`Duplicate action kind: ${kind.action}`)
      this.kinds.set(kind.action, kind)
      return () => { this.kinds.delete(kind.action) }
    }, `action-cards: ${kind.action}`)
    return () => { void dispose() }
  }
  /** @param session - open Session. @returns admitted proposals and latest decisions, without executing work. */
  view(session: Session): ActionCardView {
    const state = this.ctx.sessionProjections.stateOf(session, 'actionCards')
    if (state === undefined) throw new Error('Action card projection is unavailable')
    return state.view
  }
  /** @param agent - receipt owner. @param decision - complete latest receipt. */
  record(agent: Agent, decision: ActionCardDecision): void { agent.session.append('action-cards/decision', decision) }

  /**
   * Act on one logged proposal. Global profile/model actions require the owner in addition to Session access.
   * @param agent - live root resolved by the Gateway from the addressed Session.
   * @param cardId - logged Assistant message identity, never caller-authored proposal fields.
   * @param verb - dismiss or a registered kind verb.
   * @param payload - optional JSON parameters; absence leaves validation to the kind.
   * @returns a settled receipt, acceptance, or explicit refusal.
   */
  @Remote
  act(agent: Agent, cardId: ActionCardId, verb: string, payload?: ActionCardFields): Promise<ActionCardResult> {
    if (this.closing || this.ctx.fiber.state === FiberState.UNLOADING) return Promise.resolve({ status: 'refused', reason: 'closing' })
    if (this.ctx.agents.get(agent.id) !== agent || agent.session.header.origin === 'subagent') return Promise.resolve({ status: 'refused', reason: 'not-live-root' })
    const view = this.view(agent.session)
    const proposal = Object.hasOwn(view.proposals, cardId) ? view.proposals[cardId] : undefined
    if (proposal === undefined) return Promise.resolve({ status: 'refused', reason: 'unknown' })
    const kind = this.kinds.get(proposal.action)
    const policy = kind !== undefined && Object.hasOwn(kind.verbs, verb) ? kind.verbs[verb] : undefined
    if (verb !== 'dismiss' && (kind === undefined || policy === undefined)) return Promise.resolve({ status: 'refused', reason: 'unavailable' })
    if (policy?.global && principalOf(this.ctx.invocation) !== undefined) return Promise.resolve({ status: 'refused', reason: 'access-denied' })
    if (policy?.writes && this.ctx.get('sandboxPolicy')?.resolve({ session: agent.session }).mode === 'read-only') return Promise.resolve({ status: 'refused', reason: 'read-only' })
    const key = JSON.stringify([agent.id, cardId])
    const pending = this.operations.get(key)
    if (pending !== undefined) return pending
    const run = async (): Promise<ActionCardResult> => {
      const previous = this.view(agent.session).decisions[cardId]
      if (previous?.phase === 'dismissed') return { status: 'settled', decision: previous }
      if (verb === 'dismiss') {
        const decision = { cardId, action: proposal.action, phase: 'dismissed' }
        this.record(agent, decision); return { status: 'settled', decision }
      }
      if (kind === undefined) return { status: 'refused', reason: 'unavailable' }
      const details = kind.validate(proposal.details)
      if (details === undefined) return { status: 'refused', reason: 'invalid' }
      return kind.act(agent, { ...proposal, details }, verb, payload)
    }
    const operation = this.ctx.agents.withInitiator(agent, run).finally(() => { this.operations.delete(key) })
    this.operations.set(key, operation)
    return operation
  }
}
