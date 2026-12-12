/** One-shot review resources; the shared registry owns the read and its cancellation. */
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type TypertClientRemote } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-experimental-client-ui-forge/remote'

type ReviewRemote = TypertClientRemote['forgePanel']
type ReviewValue = Extract<Awaited<ReturnType<ReviewRemote['read']>>, { readonly ok: true }>['value']

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { 'forge-review': ReviewValue }
}

/**
 * @param sessionId - existing Session.
 * @param url - user-selected change request.
 * @param attempt - explicit refresh identity.
 * @returns a credential-free resource address.
 */
export function reviewAddress(sessionId: SessionId, url: string, attempt: number): string {
  const query = new URLSearchParams({ url, attempt: String(attempt) })
  return `dsh-resource://forge-review/session/${encodeURIComponent(sessionId)}?${query}`
}

/** @param remote - this package’s generated namespace. @returns a single-read provider with no polling or retries. */
export function reviewResources(remote: ReviewRemote): ResourceProvider<'forge-review'> {
  return { protocol: 'forge-review', async *open(address, { signal }) {
    const target = new URL(address)
    const match = /^\/session\/([^/]+)$/u.exec(target.pathname)
    const url = target.searchParams.get('url')
    if (target.protocol !== 'dsh-resource:' || target.hostname !== 'forge-review' || match?.[1] === undefined || url === null) {
      yield { ok: false, error: new RemoteError('gateway/bad-request', 'Invalid code-review resource address.', {}) }
      return
    }
    let sessionId: SessionId
    try { sessionId = decodeURIComponent(match[1]) as SessionId } catch (_invalidEncoding) {
      yield { ok: false, error: new RemoteError('gateway/bad-request', 'Invalid code-review Session address.', {}) }
      return
    }
    if (signal.aborted) return
    yield await remote.read(sessionId, url, signal)
  } }
}
