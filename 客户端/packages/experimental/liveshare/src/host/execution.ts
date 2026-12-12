/** Agent execution ownership: viewer turns use a separate route and never execute a Host tool. */
import type { Agent, AgentHandle, ModelSelection } from '@deepseek-ai/dsh-agent'
import type { LlmCallConfig } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tools'
import type { ShareViewerPrincipal } from '../types.ts'
import { denied } from './reader.ts'

interface Driving { readonly agent: Agent; readonly viewer: ShareViewerPrincipal; readonly restore: Readonly<ModelSelection> | undefined }
interface Child { readonly handle: AgentHandle; readonly viewer: ShareViewerPrincipal }

/** Keeps tool enforcement installed through cancellation settlement and child disposal. */
export class ViewerExecution {
  private readonly driving = new Map<SessionId, Driving>()
  private readonly children = new Map<SessionId, Child>()
  private readonly installed = new WeakSet<Agent>()

  /** @param route - explicit viewer-only inference route. @param permitted - current-grant test. */
  constructor(private readonly route: LlmCallConfig,
    private readonly permitted: (viewer: ShareViewerPrincipal, sessionId: SessionId) => boolean) {}

  /**
   * Mark one admitted viewer turn before synchronous inbox insertion.
   * @param agent - live Session's Agent.
   * @param viewer - authenticated grant generation.
   */
  begin(agent: Agent, viewer: ShareViewerPrincipal): void {
    if (!this.permitted(viewer, agent.id)) throw denied('write-not-granted')
    const current = this.driving.get(agent.id)
    if (agent.status !== 'idle' && current?.viewer !== viewer) throw denied('owner-or-other-reader-busy')
    const restore = current?.restore ?? (this.children.has(agent.id) ? undefined : agent.model?.current())
    if (!this.children.has(agent.id) && restore === undefined) throw denied('source-model-unavailable')
    this.install(agent)
    this.driving.set(agent.id, { agent, viewer, restore })
  }

  /**
   * Record a committed child whose tool-denied scope was installed before publication.
   * @param handle - owned child lifecycle.
   * @param viewer - creator identity and grant generation.
   */
  own(handle: AgentHandle, viewer: ShareViewerPrincipal): void { this.children.set(handle.agent.id, { handle, viewer }) }

  /**
   * Install permanent child protection before publication; it survives grant revocation until Agent disposal.
   * @param agent - unpublished child Agent.
   * @param viewer - authenticated creator.
   */
  protectChild(agent: Agent, viewer: ShareViewerPrincipal): void {
    agent.ctx.tools.guard(() => 'LiveShare viewers cannot execute Host tools.')
    agent.ctx.on('agent/current-model', (_request, next) => { next(); return { ...this.route } }, { prepend: true })
    agent.ctx.on('agent/request', async (_request, next) => { await next(); return { ...this.route } }, { prepend: true })
    agent.ctx.on('agent/pre-step', async (_request, next) => {
      const decision = await next()
      const current = this.driving.get(agent.id)?.viewer
      return current !== undefined && sameActor(viewer, current) && this.permitted(current, agent.id)
        ? decision : { kind: 'reject' }
    }, { prepend: true })
  }

  /**
   * Whether this actor owns a child of the same share; another actor can never claim it.
   * @param viewer - current reader.
   * @param sessionId - addressed Session.
   * @returns true for this share/actor's child, including after a permission replacement.
   */
  owns(viewer: ShareViewerPrincipal, sessionId: SessionId): boolean {
    const child = this.children.get(sessionId)
    return child !== undefined && sameActor(child.viewer, viewer)
  }

  /**
   * Cancel only viewer-owned work and await its quiescence; an owner's own turn remains untouched.
   * @param matches - revoked grant identity predicate.
   * @returns completion after affected active turns have stopped.
   */
  async revoke(matches: (viewer: ShareViewerPrincipal) => boolean): Promise<void> {
    const agents = new Set<Agent>()
    for (const { agent, viewer } of this.driving.values()) if (matches(viewer)) agents.add(agent)
    for (const { handle, viewer } of this.children.values()) if (matches(viewer)) agents.add(handle.agent)
    for (const agent of agents) agent.cancel({ kind: 'hook', reason: 'LiveShare grant ended' })
    await Promise.all([...agents].map(agent => agent.whenIdle()))
  }

  /** Stop children before the plugin's policy and turn guards unwind. */
  async close(): Promise<void> {
    await this.revoke(() => true)
    await Promise.all([...this.children.values()].map(child => child.handle.dispose()))
    this.children.clear()
  }

  /**
   * Cancel only a turn whose accepted input belongs to this reader.
   * @param agent - addressed live Agent.
   * @param viewer - caller's fixed identity.
   */
  cancel(agent: Agent, viewer: ShareViewerPrincipal): void {
    if (this.driving.get(agent.id)?.viewer.generation !== viewer.generation) throw denied('turn-not-owned')
    agent.cancel({ kind: 'user' })
  }

  private install(agent: Agent): void {
    if (this.installed.has(agent)) return
    this.installed.add(agent)
    // Scope-owned enforcement remains after the share plugin unloads; it does not grant anything itself.
    agent.ctx.tools.guard(() => this.driving.has(agent.id) ? 'LiveShare viewers cannot execute Host tools.' : undefined)
    // The loop captures this selection before assembly; request controls cannot override a fixed route.
    agent.ctx.on('agent/current-model', (_request, next) => {
      const selected = next()
      return this.driving.has(agent.id) ? { ...this.route } : selected
    }, { prepend: true })
    agent.ctx.on('agent/request', async (_request, next) => {
      const value = await next()
      const driving = this.driving.get(agent.id)
      if (!driving) return value
      if (!this.permitted(driving.viewer, agent.id)) throw denied('grant-revoked')
      return { ...this.route }
    }, { prepend: true })
    agent.ctx.on('agent/pre-step', async (request, next) => {
      const decision = await next()
      const driving = this.driving.get(agent.id)
      if (!driving) return decision
      if (!this.permitted(driving.viewer, agent.id)) return { kind: 'reject' }
      // Owner input never inherits a viewer's restricted route or starts inside its tool-denied turn.
      const foreign = request.messages.some(message => !('principal' in message.source)
        || message.source.principal.kind !== 'share-viewer'
        || message.source.principal.generation !== driving.viewer.generation)
      return foreign ? { kind: 'reject' } : decision
    }, { prepend: true })
    agent.ctx.on('agent/status', ({ status }) => {
      if (status !== 'idle') return
      const driving = this.driving.get(agent.id)
      this.driving.delete(agent.id)
      const selected = agent.model?.current()
      // Preserve an owner's explicit intervening choice instead of restoring over it.
      if (driving?.restore !== undefined && selected?.provider === this.route.provider && selected.model === this.route.model)
        agent.model?.select(driving.restore)
    })
  }
}

function sameActor(left: ShareViewerPrincipal, right: ShareViewerPrincipal): boolean {
  return left.shareId === right.shareId && left.actor.providerId === right.actor.providerId
    && left.actor.tenantId === right.actor.tenantId && left.actor.subjectId === right.actor.subjectId
}
