/** Opt-in LiveShare Host: per-actor grants enforced by the real Gateway, not UI visibility. */
import { randomUUID } from 'node:crypto'
import { Service, type Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { Peer } from '@deepseek-ai/dsh-host-authentication'
import { Remote, TypertRemoteService, principalOf } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-api-gateway'
import type { RemoteAccessBinding, RemoteAccessRole } from '@deepseek-ai/dsh-api-remote-access'
import type {} from '@deepseek-ai/dsh-session-query'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { SessionId, SessionLogOffset, buildForkSeed } from '@deepseek-ai/dsh-session'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { SessionPromptRequest, SessionCancelRequest } from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-tools'
import { identityKeyOf, parseIdentity, type IdentityTriple } from '@deepseek-ai/dsh-experimental-liveshare-protocol'
import type { CreateShareRequest, ForkShareRequest, GrantShareRequest, RevokeShareRequest, ShareId, SharePermissions, ShareView, ShareViewerPrincipal } from './types.ts'
import { Reader, denied, type ViewerConnection } from './host/reader.ts'
import { ViewerExecution } from './host/execution.ts'
export type * from './types.ts'

/** Optional capability and complete-frame budgets; an enabled Host requires explicit deployment values. */
export interface Config {
  readonly enabled?: boolean
  readonly viewerProvider?: string
  readonly viewerModel?: string
  /** Full UTF-8 frame limit, at least 1024 bytes to carry a bounded refusal. */
  readonly maxFrameBytes?: number
  readonly maxStreamsPerReader?: number
}

interface Grant {
  readonly actor: IdentityTriple
  readonly permissions: SharePermissions
  readonly generation: number
  readonly readers: Set<Reader>
}
interface Share { readonly view: ShareView; readonly grants: Map<string, Grant> }
const WRITE: RemoteAccessRole<'session'> = { name: 'liveshare:write', resource: 'session',
  actions: ['liveshareShares/prompt', 'liveshareShares/cancel'] }
const FORK: RemoteAccessRole<'session'> = { name: 'liveshare:fork', resource: 'session', actions: ['liveshareShares/fork'] }
const READ: RemoteAccessRole<'session'> = { name: 'liveshare:read', resource: 'session', actions: ['session/page', 'session/follow', 'session/projections'] }

declare module '@deepseek-ai/cordis' { interface Context { liveshareShares: LiveshareShares } }

/** Process-local owner share management. An external transport must authenticate actors before connect(). */
export default class LiveshareShares extends TypertRemoteService {
  static inject = ['typert', 'typertGateway', 'remoteAccess', 'sessions', 'sessionQuery', 'agents', 'tools']
  static Config: z<Config> = z.object({ enabled: z.boolean().default(false),
    viewerProvider: z.string().min(1), viewerModel: z.string().min(1),
    maxFrameBytes: z.natural().min(1024), maxStreamsPerReader: z.natural().min(1) })
  private readonly shares = new Map<ShareId, Share>()
  private readonly life = new AbortController()
  private generation = 0
  private readonly home: Context
  private readonly execution: ViewerExecution
  private readonly forks = new Map<string, Promise<{ sessionId: SessionId }>>()
  private readonly childIds = new Set<SessionId>()
  private readonly promptReceipts = new Set<string>()

  /** @param ctx - Host services. @param config - explicit opt-in and inference/budget policy. */
  constructor(ctx: Context, private readonly config: Config = {}) {
    super(ctx, 'liveshareShares')
    this.home = ctx
    this.execution = new ViewerExecution({ provider: config.viewerProvider ?? '', model: config.viewerModel ?? '' },
      (viewer, sessionId) => this.canDrive(viewer, sessionId))
    if (config.enabled === true && (!config.viewerProvider || !config.viewerModel
      || config.maxFrameBytes === undefined || config.maxStreamsPerReader === undefined))
      throw new Error('LiveShare enabled requires viewerProvider, viewerModel, maxFrameBytes and maxStreamsPerReader.')
  }

  protected [Service.init](): void {
    if (this.config.enabled !== true) return
    this.home.remoteAccess.registerPolicy('share-viewer', { bindings: viewer => this.bindings(viewer), explain: () => 'share-not-granted' })
    this.home.effect(() => async () => {
      this.life.abort()
      const readers = [...this.shares.values()].flatMap(share => [...share.grants.values()].flatMap(grant => [...grant.readers]))
      this.shares.clear()
      this.home.remoteAccess.invalidate()
      await Promise.all(readers.map(reader => reader.close()))
      await this.execution.close()
    }, 'liveshare: revoke readers before policy unload')
  }

  /**
   * Create an unpublished process-local share for one existing ordinary Session.
   * @param request - exact source Session identity.
   * @returns opaque share identity; no actor has permissions until granted.
   */
  @Remote
  async create(request: CreateShareRequest): Promise<ShareView> {
    this.owner()
    if (typeof request.sessionId !== 'string' || !request.sessionId) throw denied('session-invalid')
    using source = await this.home.sessionQuery.observeSession(request.sessionId, { projectionMode: 'none' })
    this.active()
    if (source.header.origin === 'subagent') throw denied('source-not-ordinary')
    const view = Object.freeze({ shareId: randomUUID() as ShareId, sessionId: request.sessionId })
    this.shares.set(view.shareId, { view, grants: new Map() })
    return view
  }

  /**
   * Atomically replace one actor's independent permissions; old reader generations stay invalid.
   * @param request - share, authenticated identity and complete permission set.
   * @returns completion after previous readers have closed.
   */
  @Remote
  async grant(request: GrantShareRequest): Promise<void> {
    this.owner()
    const share = this.shares.get(request.shareId)
    const actor = parseIdentity(request.actor)
    const permissions = request.permissions
    if (!share || !actor || typeof permissions.read !== 'boolean'
      || typeof permissions.write !== 'boolean' || typeof permissions.fork !== 'boolean')
      throw denied('grant-invalid')
    const key = identityKeyOf(actor)
    const before = share.grants.get(key)
    share.grants.set(key, { actor: Object.freeze(actor), permissions: Object.freeze({ ...permissions }),
      generation: ++this.generation, readers: new Set() })
    this.home.remoteAccess.invalidate()
    await Promise.all([...before?.readers ?? []].map(reader => reader.close()))
    if (before) await this.execution.revoke(viewer => viewer.generation === before.generation)
  }

  /**
   * Revoke one identity or stop the entire share; committed history is not rolled back.
   * @param request - share and optional actor.
   * @returns completion after affected Peers have closed.
   */
  @Remote
  async revoke(request: RevokeShareRequest): Promise<void> {
    this.owner()
    const share = this.shares.get(request.shareId)
    if (!share) return
    let grants: Grant[]
    if (request.actor === undefined) { grants = [...share.grants.values()]; this.shares.delete(request.shareId) }
    else { const actor = parseIdentity(request.actor); if (!actor) throw denied('actor-invalid'); const key = identityKeyOf(actor); const grant = share.grants.get(key); share.grants.delete(key); grants = grant === undefined ? [] : [grant] }
    this.home.remoteAccess.invalidate()
    await Promise.all(grants.flatMap(grant => [...grant.readers].map(reader => reader.close())))
    await this.execution.revoke(viewer => grants.some(grant => grant.generation === viewer.generation))
  }

  /**
   * Admit text into exactly one granted conversation without an asynchronous owner-credential lookup.
   * @param request - queued text only; steering, continuation, uploads and native commands are refused.
   * @returns an idempotent acknowledgement after durable inbox admission.
   */
  @Remote({ resources: { session: (request: SessionPromptRequest) => request.sessionId } })
  prompt(request: SessionPromptRequest): { accepted: true } {
    const viewer = this.viewer()
    if (!this.canDrive(viewer, request.sessionId)) throw denied('write-not-granted')
    if (typeof request.requestId !== 'string' || !request.requestId || request.mode !== 'queue'
      || request.continueFromSeq !== undefined || !request.content.length
      || !request.content.every(part => part.type === 'text' && typeof part.text === 'string')
      || !request.content.some(part => part.type === 'text' && part.text.trim())) throw denied('text-queue-only')
    const text = request.content.map(part => part.type === 'text' ? part.text : '').join('')
    if (text.trimStart().startsWith('/')) throw denied('native-command-not-permitted')
    const receipt = `${viewer.generation}:${request.sessionId}:${request.requestId}`
    if (this.promptReceipts.has(receipt)) return { accepted: true }
    const agent = this.liveAgent(request.sessionId)
    this.execution.begin(agent, viewer)
    const principal = principalOf(this.ctx.invocation)
    if (principal === undefined) throw denied('viewer-required')
    agent.followup(createUserMessage({ content: request.content.map(part => ({ type: 'text', text: part.type === 'text' ? part.text : '' })),
      source: { kind: 'user', rpcId: request.requestId, principal } }))
    this.promptReceipts.add(receipt)
    return { accepted: true }
  }

  /**
   * Cancel only this reader's accepted turn, never the owner's own work.
   * @param request - explicitly granted Session.
   * @returns acknowledgement after cancellation was requested.
   */
  @Remote({ resources: { session: (request: SessionCancelRequest) => request.sessionId } })
  cancel(request: SessionCancelRequest): { cancelled: true } {
    const viewer = this.viewer()
    if (!this.canDrive(viewer, request.sessionId)) throw denied('write-not-granted')
    this.execution.cancel(this.liveAgent(request.sessionId), viewer)
    return { cancelled: true }
  }

  /**
   * Create a tool-denied child for this share and actor at the latest completed turn.
   * @param request - granted source and stable operation id.
   * @returns the same committed child for every retry of that operation.
   */
  @Remote({ resources: { session: (request: ForkShareRequest) => request.sessionId } })
  fork(request: ForkShareRequest): Promise<{ sessionId: SessionId }> {
    const viewer = this.viewer()
    const grant = this.current(viewer)
    if (!grant?.permissions.fork || typeof request.operationId !== 'string' || !request.operationId
      || (request.sessionId !== this.shares.get(viewer.shareId)?.view.sessionId && !this.execution.owns(viewer, request.sessionId)))
      throw denied('fork-not-granted')
    const key = JSON.stringify([viewer.shareId, identityKeyOf(viewer.actor), request.operationId])
    const existing = this.forks.get(key)
    if (existing) return existing
    const operation = this.createFork(request, viewer)
    this.forks.set(key, operation)
    void operation.catch(() => { if (this.forks.get(key) === operation) this.forks.delete(key) })
    return operation
  }

  private async createFork(request: ForkShareRequest, viewer: ShareViewerPrincipal): Promise<{ sessionId: SessionId }> {
    using source = await this.home.sessionQuery.observeSession(request.sessionId, { projectionMode: 'none' })
    const boundary = source.events.findLast((event: SessionEvent) => event.type === 'turn/end')?.seq
    if (boundary === undefined) throw denied('fork-needs-completed-turn')
    const seed = buildForkSeed(source.events, boundary)
    const childId = SessionId(`liveshare-${randomUUID()}`)
    const allowed = () => this.current(viewer)?.permissions.fork === true
    if (!allowed()) throw denied('grant-revoked')
    const provider = this.config.viewerProvider
    const model = this.config.viewerModel
    if (!provider || !model) throw denied('disabled')
    const handle = await this.home.agents.create({ sessionId: childId, seed, inheritedEventCount: SessionLogOffset(boundary + 1),
      meta: { parentSession: request.sessionId, isSeeded: true }, signal: this.life.signal,
      agentOptions: { provider, model },
      setup: (_agentCtx, agent) => {
        agent.inbox.clear()
        this.execution.protectChild(agent, viewer)
        return { commit: () => { if (!allowed()) throw denied('grant-revoked') } }
      } })
    if (!allowed()) { await handle.dispose(); throw denied('grant-revoked') }
    this.execution.own(handle, viewer)
    this.childIds.add(childId)
    this.home.remoteAccess.invalidate()
    return { sessionId: childId }
  }

  private viewer(): ShareViewerPrincipal {
    this.active()
    const principal = this.ctx.invocation?.peer.principal
    if (principal?.kind !== 'share-viewer' || this.current(principal) === undefined) throw denied('viewer-required')
    return principal
  }
  private liveAgent(id: SessionId): Agent {
    const agent = this.home.agents.get(id)
    if (!agent) throw denied('session-not-live')
    return agent
  }

  /**
   * Bind a separately authenticated transport identity to a new non-owner Peer. Never exposed as Remote.
   * @param shareId - share selected by the authenticated transport.
   * @param actor - identity verified by that transport, never read from viewer request body.
   * @returns an owned reader; transport disconnect must call close().
   */
  connect(shareId: ShareId, actor: IdentityTriple): ViewerConnection {
    this.owner()
    const parsed = parseIdentity(actor)
    const grant = parsed === undefined ? undefined : this.shares.get(shareId)?.grants.get(identityKeyOf(parsed))
    if (!grant) throw denied('share-not-granted')
    const principal: ShareViewerPrincipal = Object.freeze({ kind: 'share-viewer', shareId, actor: grant.actor, generation: grant.generation })
    const maxBytes = this.config.maxFrameBytes
    const maxStreams = this.config.maxStreamsPerReader
    if (maxBytes === undefined || maxStreams === undefined) throw denied('disabled')
    const peer = new Peer(this.home, { principal, interactions: 'none' })
    const reader = new Reader(this.home, peer, principal, maxBytes, maxStreams,
      () => this.current(principal) === grant, () => grant.readers.delete(reader))
    grant.readers.add(reader)
    return reader
  }

  private current(viewer: ShareViewerPrincipal): Grant | undefined {
    if (this.life.signal.aborted) return undefined
    const grant = this.shares.get(viewer.shareId)?.grants.get(identityKeyOf(viewer.actor))
    return grant?.generation === viewer.generation ? grant : undefined
  }
  private bindings(viewer: ShareViewerPrincipal): readonly RemoteAccessBinding[] {
    const grant = this.current(viewer)
    const share = this.shares.get(viewer.shareId)
    if (!grant || !share) return []
    const values: RemoteAccessBinding[] = []
    for (const id of [share.view.sessionId, ...[...this.childIds].filter(id => this.execution.owns(viewer, id))]) {
      const resource = { kind: 'session' as const, id }
      if (grant.permissions.read) values.push({ role: READ, resource })
      if (id === share.view.sessionId ? grant.permissions.write : grant.permissions.fork) values.push({ role: WRITE, resource })
      if (grant.permissions.fork) values.push({ role: FORK, resource })
    }
    return values
  }
  private canDrive(viewer: ShareViewerPrincipal, id: SessionId): boolean {
    const grant = this.current(viewer)
    return grant !== undefined && (this.shares.get(viewer.shareId)?.view.sessionId === id
      ? grant.permissions.write : grant.permissions.fork && this.execution.owns(viewer, id))
  }
  private owner(): void { if (principalOf(this.ctx.invocation) !== undefined) throw denied('owner-required'); this.active() }
  private active(): void { if (this.config.enabled !== true || this.life.signal.aborted) throw denied('disabled') }
}
