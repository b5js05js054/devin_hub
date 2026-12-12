/** The resource holds the existing remote projection; credentials and carriers never become resource values. */
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { LiveshareViewer, RemoteSessionView } from './index.ts'
import type { Context } from '@deepseek-ai/cordis'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { liveshare: RemoteSessionView }
}

/**
 * @param client - existing projection owner.
 * @param target - authenticated carrier for one join lifetime.
 * @param address - credential-free address for this target.
 * @returns one protocol provider, closing its projection after the last holder leaves.
 */
export function viewerResource(
  client: Context['liveshareClient'], target: LiveshareViewer, address: string,
): ResourceProvider<'liveshare'> {
  return { protocol: 'liveshare', async *open(requested, { signal }) {
    if (signal.aborted) return
    if (requested !== address || target.transport.closed.aborted) {
      yield { ok: true, value: { phase: 'closed', records: [] } }
      return
    }
    const projection = client.open(target.transport, target.sessionId)
    let changed = true
    let wake: (() => void) | undefined
    const notify = (): void => { changed = true; wake?.(); wake = undefined }
    const off = projection.state.subscribe(notify)
    signal.addEventListener('abort', notify, { once: true })
    // Projection closure is the only displayed refusal; a rejected opening never exposes wire details.
    void projection.ready.catch((_refusedOpening: unknown) => { notify() })
    try {
      while (!signal.aborted) {
        if (!changed) await new Promise<void>((resolve) => { wake = resolve })
        // oxlint-disable-next-line typescript/no-unnecessary-condition -- The last holder can leave during the await.
        if (signal.aborted) return
        changed = false
        const value = projection.state.getSnapshot()
        yield { ok: true, value }
        if (value.phase === 'closed') return
      }
    } finally {
      off()
      signal.removeEventListener('abort', notify)
      await projection.close()
    }
  } }
}
