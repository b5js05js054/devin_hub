/** Read-only plugin detail resources; each address owns its cancellation and language. */
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { BundleDetail } from '@deepseek-ai/dsh-plugin-manager/types'
import { RemoteError, remoteErrorOf, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap { 'plugin-detail': BundleDetail }
}
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap { 'plugin-manager/detail-read-failed': Record<string, never> }
}

/** @param read - generated Host description reader. @returns an abort-aware detail resource provider. */
export function detailResourceProvider(read: (name: string, language: string) => Promise<RemoteResult<BundleDetail>>): ResourceProvider<'plugin-detail'> {
  return { protocol: 'plugin-detail', async *open(address, { signal }) {
    const url = new URL(address)
    try {
      const name = decodeURIComponent(url.pathname.slice(1))
      const language = url.searchParams.get('language') ?? 'en'
      const result = await read(name, language)
      if (!signal.aborted) yield result
    } catch (error) {
      if (!signal.aborted) yield { ok: false, error: remoteErrorOf(error)
        ?? new RemoteError('plugin-manager/detail-read-failed', 'Could not read plugin details', {}, { cause: error }) }
    }
  } }
}
