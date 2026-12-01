/** Suppress native summary dispatches after the final adapter explicitly claims compression. */

import type { Context } from '@deepseek-ai/cordis'
import { isCompactionRefused } from '@deepseek-ai/dsh-compaction'
import { COMPACTION_REFUSED_CODE } from '@deepseek-ai/dsh-llm'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'

/**
 * Track refusals for the lifetime of each session, including summaries submitted by other backends.
 * @param ctx - compaction service context that owns these registrations.
 */
export function registerRouteOwnership(ctx: Context): void {
  const refusedBySession = new Map<SessionId, Set<string>>()
  ctx.on('session/disposed', (session) => { refusedBySession.delete(session.id) })
  ctx.on('llm/auxiliary-dispatch', ({ purpose, sessionId, provider, model, signal }, next) => {
    if (purpose !== 'compaction' || sessionId === undefined) return next()
    let refused = refusedBySession.get(sessionId)
    if (refused === undefined) {
      refused = new Set()
      refusedBySession.set(sessionId, refused)
    }
    return dispatchSummary(refused, JSON.stringify([provider, model]), signal, next)
  })
}

async function* dispatchSummary(
  refused: Set<string>,
  route: string,
  signal: AbortSignal | undefined,
  dispatch: () => AsyncIterable<StreamChunk>,
): AsyncIterable<StreamChunk> {
  if (refused.has(route)) {
    signal?.throwIfAborted()
    yield { type: 'finish', reason: { kind: 'error', failure: {
      code: COMPACTION_REFUSED_CODE, message: 'The current summary route manages context compression.',
    } } }
    return
  }
  for await (const chunk of dispatch()) {
    if (chunk.type !== 'finish' || (chunk.reason.kind !== 'error' && chunk.reason.kind !== 'aborted')
      || !isCompactionRefused(chunk.reason.failure)) {
      yield chunk
      continue
    }
    const aborted = chunk.reason.kind === 'aborted' || signal?.aborted === true
    if (!aborted) refused.add(route)
    yield {
      ...chunk,
      reason: {
        kind: aborted ? 'aborted' : 'error',
        failure: { ...chunk.reason.failure, code: aborted ? 'ABORTED' : COMPACTION_REFUSED_CODE },
      },
    }
  }
}
