/** Session references acquired for one Sidebar occurrence; release never deletes or stops the Host Session. */
import type { ISessions, SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { ConversationBinding, UiConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-api-session-controller/client' { interface SessionReferenceSourceMap { sidechat: unknown } }
declare module '@deepseek-ai/dsh-client-ui-slots' { interface ResourceProtocolMap { sidechat: SessionReference } }
const prefix = 'dsh-resource://sidechat/session/'
/** @param id - child Session. @returns canonical Sidebar address. */
export function sidechatAddress(id: SessionId): string { return prefix + encodeURIComponent(id) }
/** @param address - untrusted restored address. @returns the Session id or absence for malformed addresses. */
export function parseSidechatAddress(address: string): SessionId | undefined {
  if (!address.startsWith(prefix)) return undefined
  const encoded = address.slice(prefix.length)
  if (encoded.length === 0 || /[/?#]/u.test(encoded)) return undefined
  try { return decodeURIComponent(encoded) as SessionId } catch (_invalidEncoding) { return undefined }
}
/**
 * Retain a child while its Sidebar resource is mounted. A closed tab releases only this hold.
 * @param sessions - standard Session reference owner.
 * @param uiConversation - retained Conversation bindings; inherited history is folded until resource cancellation.
 * @returns side resource provider with actionable failure frames.
 */
export function sidechatResourceProvider(
  sessions: Pick<ISessions, 'retain'>, uiConversation: Pick<UiConversation, 'binding'>,
): ResourceProvider<'sidechat'> {
  return { protocol: 'sidechat', async *open(address, { signal }) {
    const id = parseSidechatAddress(address)
    if (id === undefined) { yield { ok: false, error: new RemoteError('gateway/bad-request', 'Invalid side conversation address.', {}) }; return }
    const aborted = (): boolean => signal.aborted
    if (aborted()) return
    let reference: SessionReference
    try { reference = sessions.retain(id, { source: 'sidechat', facets: { conversation: true }, signal }) } catch (error) {
      yield { ok: false, error: remoteErrorOf(error) ?? new RemoteError('gateway/internal', 'Open the source and retry this side conversation.', {}) }; return
    }
    let conversation: ConversationBinding | undefined
    const unfold = (): void => { conversation?.setInheritedHistoryFolded(false) }
    try {
      conversation = uiConversation.binding(reference.binding)
      signal.addEventListener('abort', unfold, { once: true })
      conversation.setInheritedHistoryFolded(true)
      yield { ok: true, value: reference }
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve()
        else signal.addEventListener('abort', () => { resolve() }, { once: true })
      })
    } finally {
      signal.removeEventListener('abort', unfold)
      // An aborted occurrence already unfolded synchronously; do not overwrite a newly reopened occurrence.
      if (!aborted()) unfold()
      reference.release()
    }
  } }
}
