/** Host-side workspace selection for cross-session message search and accounting. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionRecord } from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-token-meter'
import type {} from '@deepseek-ai/dsh-workspace'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { SessionUsageRequest, SessionUsageValue } from './types.ts'

/** Intersect the addressed workspace with the caller's current session grants. */
export class WorkspaceScope {
  private readonly projects = new Map<SessionId, string>()
  private readonly parents = new Map<SessionId, SessionId>()
  private readonly workspaceId
  readonly cwd: string

  constructor(
    private readonly ctx: Context, records: readonly SessionRecord[],
    private readonly anchor: SessionId | undefined, launchCwd: string,
    private readonly allows: (session: SessionId) => boolean,
  ) {
    const header = anchor === undefined ? undefined : records.find(row => row.header.id === anchor)?.header
    if (anchor !== undefined && (!allows(anchor) || header?.cwd === undefined)) {
      throw new RemoteError('gateway/bad-request', 'Workspace anchor is unavailable', {})
    }
    this.cwd = header?.cwd ?? launchCwd
    for (const { header: row } of records) {
      if (row.cwd !== undefined) this.projects.set(row.id, row.cwd)
      if (row.parentSession && row.origin === 'subagent') this.parents.set(row.id, row.parentSession)
    }
    const workspaces = ctx.get('workspaceRegistry')?.list() ?? []
    this.workspaceId = workspaces.find(workspace => workspace.path === this.cwd
      || (anchor !== undefined && workspace.sessionIds.includes(anchor)))?.id
  }

  /** Re-list the authoritative headers after an asynchronous read, including unregistered directories.
   * @param candidates - previously selected sessions.
   * @param signal - cancellation of the header read.
   * @param allProjects - whether the original request included every authorized project.
   * @returns sessions that still exist in the original workspace and still have access.
   */
  async current(candidates: Iterable<SessionId>, signal: AbortSignal, allProjects = false): Promise<Map<SessionId, string>> {
    const records = await this.ctx.sessionQuery.listSessions(signal)
    signal.throwIfAborted()
    if (this.anchor !== undefined && (!records.some(record => record.header.id === this.anchor && record.header.cwd === this.cwd) || !this.allows(this.anchor))) return new Map()
    const fresh = new WorkspaceScope(this.ctx, records, this.anchor, this.cwd, this.allows)
    if (this.workspaceId !== fresh.workspaceId) return new Map()
    return fresh.eligible(allProjects, candidates)
  }

  /** Read membership and grants together immediately before each provider operation.
   * @param allProjects - include authorized sessions from every project in a usage report.
   * @param candidates - previously selected ids to recheck for delivery.
   * @returns eligible session ids with their project directories.
   */
  eligible(allProjects = false, candidates: Iterable<SessionId> = this.projects.keys()): Map<SessionId, string> {
    const entries = new Map<SessionId, string>()
    if (this.anchor !== undefined && !this.allows(this.anchor)) return entries
    const workspace = this.workspaceId === undefined ? undefined : this.ctx.workspaceRegistry.get(this.workspaceId)
    if (this.workspaceId !== undefined && workspace === undefined) return entries
    const members = workspace === undefined ? undefined : new Set(workspace.sessionIds)
    const belongs = (id: SessionId): boolean => {
      if (members === undefined || allProjects) return true
      const seen = new Set<SessionId>()
      let current: SessionId | undefined = id
      while (current !== undefined && !seen.has(current)) {
        if (members.has(current)) return true
        seen.add(current)
        current = this.parents.get(current)
      }
      return false
    }
    if (this.anchor !== undefined && !belongs(this.anchor)) return entries
    for (const id of candidates) {
      const cwd = this.projects.get(id)
      if (cwd !== undefined && (allProjects || cwd === this.cwd) && belongs(id) && this.allows(id)) {
        entries.set(id, cwd)
      }
    }
    return entries
  }
}

/** Aggregate only authorized session observations, rechecking grants before delivering the report.
 * @param ctx - scoped Session Remote context.
 * @param request - workspace anchor and grouping dimension.
 * @param signal - caller cancellation.
 * @returns measured subtotals and unavailable coverage.
 */
export async function workspaceUsage(ctx: Context, request: SessionUsageRequest, signal: AbortSignal): Promise<SessionUsageValue> {
  const meter = ctx.get('tokenMeter')
  if (!meter) throw new RemoteError('gateway/internal', 'Token meter is unavailable', {})
  const records = await ctx.sessionQuery.listSessions(signal)
  signal.throwIfAborted()
  const allows = (id: SessionId): boolean => ctx.remoteAccess.allows({ kind: 'session', id })
  const scope = new WorkspaceScope(ctx, records, request.sessionId, process.cwd(), allows)
  const all = request.scope === 'all-projects'
  const selected = scope.eligible(all)
  const ledger = meter.report(request.groupBy)
  const observed = new Set<SessionId>()
  for (const [id, project] of selected) {
    signal.throwIfAborted()
    if (!allows(id)) continue
    using cut = await ctx.sessionQuery.observeSession(id, { signal, projectionMode: request.groupBy === 'expert' ? 'all' : 'none' })
    if (!allows(id) || cut.header.cwd !== project) continue
    const identity = cut.projections?.values.subagent
    const label = identity && identity.seq >= cut.inheritedEventCount ? identity.label : undefined
    ledger.add({ events: cut.events, inheritedEventCount: cut.inheritedEventCount, project,
      expert: label?.startsWith('expert:') ? label.slice('expert:'.length) : null })
    observed.add(id)
  }
  signal.throwIfAborted()
  const current = await scope.current(observed, signal, all)
  if ([...observed].some(id => !current.has(id))) {
    throw new RemoteError('remote-access/denied', 'Session access changed while reading usage', {
      action: 'session/usageReport', reason: 'no-allow',
    })
  }
  return { rows: ledger.rows(), sessionCount: observed.size, providerBilledUsd: null }
}
