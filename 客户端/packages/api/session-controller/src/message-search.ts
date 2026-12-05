/** Message-only search scoped before ranking and checked again before delivery. */
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { buildSessionEventRecords, SessionQueryError, type SessionSearchCursor } from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-session-query-sqlite'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { WorkspaceScope } from './workspace-insights.ts'
import { SESSION_SEARCH_RESULT_LIMIT, SESSION_SEARCH_SNIPPET_MAX_CODE_POINTS, type SessionSearchRequest, type SessionSearchValue, type SessionSearchItem, type SessionSearchMatchRequest } from './types.ts'

const SEARCH_PROVIDER_CALL_LIMIT = 100
const SESSION_SEARCH_QUERY_MAX_CHARS = 500
const MESSAGE_TYPES = new Set(['user/message', 'assistant/message'])

/**
 * Return the longest prefix containing at most `maximum` Unicode code points.
 * @param value - source text.
 * @param maximum - maximum number of Unicode code points.
 * @returns the source text or its longest allowed prefix.
 */
export function truncateUnicodeCodePoints(value: string, maximum: number): string {
  let count = 0
  let end = 0
  for (const codePoint of value) {
    if (count === maximum) return value.slice(0, end)
    count++
    end += codePoint.length
  }
  return value
}

function normalizeSearchQuery(query: string): string {
  const normalized = query.trim()
  if (normalized.length === 0) {
    throw new RemoteError('gateway/bad-request', 'session search query must not be empty', {})
  }
  if (normalized.length > SESSION_SEARCH_QUERY_MAX_CHARS) {
    throw new RemoteError(
      'gateway/bad-request',
      `session search query must contain at most ${SESSION_SEARCH_QUERY_MAX_CHARS} UTF-16 code units`,
      {},
    )
  }
  if (normalized.includes('\0')) {
    throw new RemoteError('gateway/bad-request', 'session search query must not contain NUL', {})
  }
  return normalized
}

/** Read the selected current message after rechecking workspace membership and session access.
 * @param ctx - services in the caller's context.
 * @param request - original workspace and durable message position.
 * @param signal - cancellation of the read.
 * @param allows - caller authorization for the anchor and the target.
 * @param launchCwd - workspace used by a search without a selected session.
 * @returns current visible text from the addressed message, or an unavailable error.
 */
export async function readWorkspaceMatch(ctx: Context, request: SessionSearchMatchRequest, signal: AbortSignal, launchCwd: string, allows: (id: SessionId) => boolean = id => ctx.remoteAccess.allows({ kind: 'session', id })): Promise<string> {
  const unavailable = (): RemoteError => new RemoteError('gateway/bad-request', 'The matched message is unavailable', {})
  const provider = ctx.get('sessionMessageIndex')
  if (!provider || !allows(request.targetId)) throw unavailable()
  const records = await ctx.sessionQuery.listSessions(signal)
  const scope = new WorkspaceScope(ctx, records, request.sessionId, launchCwd, allows)
  const permitted = (): boolean => scope.eligible(false, [request.targetId]).has(request.targetId)
  if (!permitted()) throw unavailable()
  using cut = await ctx.sessionQuery.observeSession(request.targetId, { signal, projectionMode: 'none' })
  signal.throwIfAborted()
  const current = await scope.current([request.targetId], signal)
  if (!current.has(request.targetId) || !ctx.get('sessionMessageIndex') || cut.header.cwd !== scope.cwd || request.seq < cut.inheritedEventCount) throw unavailable()
  const event = cut.events[request.seq]
  if (!event || buildSessionEventRecords(request.targetId, cut.events)[request.seq]?.surface !== 'current') throw unavailable()
  const content = event.type === 'assistant/message' ? event.data.message.content
    : event.type === 'user/message' && event.data.source.kind === 'user' ? event.data.content : []
  const text = content.flatMap(block => block.type === 'text' ? [block.text] : []).join('\n')
  if (!text.trim()) throw unavailable()
  return text
}

/** Search conversation messages without resuming an Agent.
 * @param ctx - services of the caller.
 * @param request - workspace anchor and literal message filters.
 * @param signal - cancellation of index and catalogue reads.
 * @param allows - current caller authorization for a Session.
 * @param launchCwd - directory used when the caller has no selected Session.
 * @returns bounded results with exact event positions.
 */
export async function searchWorkspaceMessages(ctx: Context, request: SessionSearchRequest, signal: AbortSignal, launchCwd: string, allows: (id: SessionId) => boolean = id => ctx.remoteAccess.allows({ kind: 'session', id })): Promise<SessionSearchValue> {
  const normalizedQuery = normalizeSearchQuery(request.query)
  const { role, from, to } = request
  if ([from, to].some(time => time !== undefined && !Number.isSafeInteger(time)) || (from !== undefined && to !== undefined && to < from)) {
    throw new RemoteError('gateway/bad-request', 'Invalid message time range', {})
  }
  signal.throwIfAborted()
  const corpus = ctx.get('sessionQuery')
  const provider = ctx.get('sessionMessageIndex')
  if (corpus === undefined) {
    throw new RemoteError(
      'gateway/internal',
      'session search is unavailable: this deployment does not mount @deepseek-ai/dsh-session-query',
      {},
    )
  }
  try {
    if (provider === undefined) return { items: [], hasMore: false, disabled: true }
    const visible = await corpus.listSessions(signal)
    signal.throwIfAborted()
    const scope = new WorkspaceScope(ctx, visible, request.sessionId, launchCwd, allows)
    let visibleIds: Map<SessionId, string>
    const authorized: SessionSearchItem[] = []
    const acceptedIds = new Set<SessionId>()
    const seenCursors = new Set<SessionSearchCursor>()
    let cursor: SessionSearchCursor | undefined
    let providerCalls = 0
    let pageLimit = SESSION_SEARCH_RESULT_LIMIT
    while (authorized.length <= SESSION_SEARCH_RESULT_LIMIT) {
      signal.throwIfAborted()
      if (providerCalls >= SEARCH_PROVIDER_CALL_LIMIT) {
        throw new Error(`session search provider exceeded the ${SEARCH_PROVIDER_CALL_LIMIT}-call work budget`)
      }
      providerCalls++
      const requestedCursor = cursor
      const requestedLimit = pageLimit
      let page
      try {
        visibleIds = scope.eligible()
        if (visibleIds.size === 0) return { items: [], hasMore: false }
        page = await provider.searchSessions({
          query: normalizedQuery,
          sessionFilters: [{ kind: 'id', values: [...visibleIds.keys()] }, { kind: 'cwd', values: [scope.cwd] }],
          eventFilters: [
            { kind: 'type', values: role === 'user' ? ['user/message'] : role === 'assistant' ? ['assistant/message'] : ['user/message', 'assistant/message'] },
            { kind: 'surface', values: ['current'] },
            ...(from === undefined && to === undefined ? [] : [{ kind: 'time' as const, ...from === undefined ? {} : { from }, ...to === undefined ? {} : { to } }]),
          ],
          limit: requestedLimit,
          ...(requestedCursor === undefined ? {} : { cursor: requestedCursor }),
        }, { signal })
        signal.throwIfAborted()
      } catch (error: unknown) {
        signal.throwIfAborted()
        if (requestedCursor === undefined
          && error instanceof SessionQueryError
          && error.code === 'SESSION_QUERY_INVALID_LIMIT'
          && requestedLimit > 1) {
          pageLimit = Math.max(1, Math.floor(requestedLimit / 2))
          continue
        }
        if (requestedCursor !== undefined
          && error instanceof SessionQueryError
          && error.code === 'SESSION_QUERY_STALE_CURSOR') {
          authorized.length = 0
          acceptedIds.clear()
          seenCursors.clear()
          cursor = undefined
          continue
        }
        throw error
      }
      if (page.items.length > requestedLimit) {
        throw new Error(`session search provider returned ${String(page.items.length)} items; maximum is ${String(requestedLimit)}`)
      }
      for (const hit of page.items) {
        if (authorized.length > SESSION_SEARCH_RESULT_LIMIT) continue
        if (!visibleIds.has(hit.header.id)
          || hit.header.cwd !== scope.cwd || !allows(hit.header.id)
          || (role !== undefined && hit.bestMatch.type !== role + '/message')
          || (from !== undefined && hit.bestMatch.time < from) || (to !== undefined && hit.bestMatch.time > to)
          || hit.bestMatch.sessionId !== hit.header.id
          || hit.bestMatch.surface !== 'current'
          || !MESSAGE_TYPES.has(hit.bestMatch.type)
          || acceptedIds.has(hit.header.id)) continue
        acceptedIds.add(hit.header.id)
        authorized.push({
          sessionId: hit.header.id,
          seq: hit.bestMatch.seq,
          role: hit.bestMatch.type === 'user/message' ? 'user' : 'assistant',
          snippet: truncateUnicodeCodePoints(hit.bestMatch.snippet, SESSION_SEARCH_SNIPPET_MAX_CODE_POINTS),
        })
      }
      if (page.nextCursor !== undefined) {
        if (seenCursors.has(page.nextCursor)) {
          throw new Error('session search provider repeated a continuation cursor')
        }
        seenCursors.add(page.nextCursor)
      }
      if (authorized.length > SESSION_SEARCH_RESULT_LIMIT || page.nextCursor === undefined) break
      cursor = page.nextCursor
    }
    if (authorized.length === 0) return { items: [], hasMore: false }
    const current = await scope.current(authorized.map(item => item.sessionId), signal)
    if (!ctx.get('sessionMessageIndex')) return { items: [], hasMore: false, disabled: true }
    const delivered = authorized.filter(item => current.has(item.sessionId))
    return { items: delivered.slice(0, SESSION_SEARCH_RESULT_LIMIT), hasMore: delivered.length > SESSION_SEARCH_RESULT_LIMIT }
  } catch (error: unknown) {
    signal.throwIfAborted()
    if (error instanceof RemoteError) throw error
    if (error instanceof SessionQueryError && error.code === 'SESSION_QUERY_ABORTED') {
      throw new RemoteError('gateway/cancelled', 'session search was aborted', {})
    }
    throw new RemoteError('gateway/internal', `session search failed: ${String(error)}`, {})
  }
}
