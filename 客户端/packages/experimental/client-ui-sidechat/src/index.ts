/** Independent side-conversation fork using the current Session façade and Agent factory. */
import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import { installModelSelection, type AgentSetup } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-agent-default-model'
import type {} from '@deepseek-ai/dsh-agent-preset-registry'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import { appendPluginRecord, buildForkSeed, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { SessionQueryError } from '@deepseek-ai/dsh-session-query'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { sideConversationsProjection } from './projection.ts'
import type { SidechatForkRequest, SidechatForkValue } from './types.ts'
export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Independent side-conversation creation, exposed as the sidechat Remote. */
    sidechat: SidechatController
  }
}

/** The optional Host owns its projection and all child Agent lifecycles, not their saved logs. */
export default class SidechatController extends TypertRemoteService {
  static inject = ['agents', 'sessions', 'sessionProjections', 'sessionController', 'sessionQuery', 'agentDefaultModel', 'workspaceRegistry', 'sessionPersistence']

  /** @param ctx - Host services supplied by the profile. */
  constructor(ctx: Context) { super(ctx, 'sidechat') }

  protected [Service.init](): void {
    this.ctx.sessionProjections.register(sideConversationsProjection)
  }

  /**
   * Fork the latest current event prefix, including an open turn, into an ordinary independent Session.
   * Pending inherited input is cancelled before preset setup. The source stays unchanged except its list record.
   * A committed child survives a later list or Workspace failure; failure details identify it for recovery.
   * @param request - source Session; a subagent, side conversation, or unstarted source is refused.
   * @returns the newly published side Session identity.
   * @throws {RemoteError} when the source is unavailable, restricted, or publication fails.
   */
  @Remote({ name: 'fork', resources: { session: (request: SidechatForkRequest) => [request.sessionId] } })
  async fork(request: SidechatForkRequest): Promise<SidechatForkValue> {
    const ctx = this.ctx
    let observation
    try { observation = await ctx.sessionQuery.observeSession(request.sessionId) } catch (error) {
      if (error instanceof SessionQueryError && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND')
        throw new RemoteError('session/not-found', `Session "${request.sessionId}" not found`, { sessionId: request.sessionId })
      throw new RemoteError('gateway/internal', 'The source conversation could not be read. Open it and try again.', {}, { cause: error })
    }
    using source = observation
    const sourceAgent = ctx.agents.get(request.sessionId)
    const parentAgent = source.header.parentSession === undefined ? undefined : ctx.agents.get(source.header.parentSession)
    if (source.header.origin === 'subagent' || source.header.origin === 'side'
      || (sourceAgent !== undefined && parentAgent !== undefined && ctx.agents.isOwnedBy(sourceAgent.id, parentAgent)))
      throw new RemoteError('gateway/bad-request', 'Subagents and side conversations cannot start a side conversation.', {})
    if (ctx.workspaceRegistry.archivedSessionIds.includes(request.sessionId))
      throw new RemoteError('gateway/bad-request', 'Restore the archived source before starting a side conversation.', {})
    let events: readonly SessionEvent[] = source.events
    // Cold query observations include in-memory interrupted closers. Only the stored prefix is inherited.
    if (source.source === 'prepared') {
      await using handle = await ctx.sessionPersistence.open(request.sessionId, 'read')
      events = (await handle.read()).events
    }
    const boundary = events.at(-1)?.seq
    if (boundary === undefined || !events.some(event => event.type === 'turn/start'))
      throw new RemoteError('session/fork-unavailable', 'This Session has no started turn to fork.', { sessionId: request.sessionId })
    const seed = buildForkSeed(events, boundary)
    const workspace = ctx.workspaceRegistry.list().find(value => value.sessionIds.includes(request.sessionId))
    const presets = ctx.get('agentPresets')
    const agentPreset = presets === undefined ? undefined : (await presets.resolve(source.projections?.values.agentPreset ?? source.header.agentPreset)).id
    const setup: AgentSetup = async (agentCtx, agent) => {
      agent.inbox.clear()
      installModelSelection(agentCtx)
      if (presets !== undefined) await presets.mount(agentCtx, agentPreset)
    }
    const childId = SessionId(`session-${randomUUID()}`)
    const selection = ctx.agentDefaultModel.currentSelection()
    try {
      await ctx.agents.create({ sessionId: childId, seed, inheritedEventCount: SessionLogOffset(boundary + 1),
        meta: { ...(source.header.cwd === undefined ? {} : { cwd: source.header.cwd }), parentSession: request.sessionId,
          isSeeded: true, origin: 'side', ...(agentPreset === undefined ? {} : { agentPreset }) },
        agentOptions: selection, setup })
    } catch (error) {
      throw new RemoteError('gateway/internal', 'The side conversation could not be created. Try again.', {}, { cause: error })
    }
    const resolved = ctx.sessions.get(request.sessionId) === undefined ? await ctx.sessionController.resolveAgent(request.sessionId) : undefined
    const parent = ctx.sessions.get(request.sessionId) ?? (resolved !== undefined && 'agent' in resolved ? resolved.agent.session : undefined)
    if (parent === undefined)
      throw new RemoteError('gateway/internal', `Side conversation "${childId}" was created but its source list could not be saved.`, {})
    const child = ctx.sessions.get(childId)
    if (child === undefined) throw new RemoteError('gateway/internal', 'The side conversation was released during creation.', {})
    appendPluginRecord(parent, 'plugin:client-ui-sidechat/forked', { sourceId: parent.id, childId, childCreatedAt: child.header.createdAt })
    await ctx.sessions.flush(parent)
    if (workspace !== undefined) {
      try { await workspace.attachSession(childId) } catch (error) {
        throw new RemoteError('session/workspace-attach-failed', 'The side conversation was saved but could not join its Workspace.',
          { sessionId: childId, workspaceId: workspace.id }, { cause: error })
      }
    }
    return { sessionId: childId }
  }
}
