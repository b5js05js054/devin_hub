/** Point-in-time live Host capability reads owned by the plugin manager page. */
import type { Context } from '@deepseek-ai/cordis'
import type { ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { PluginSessionCapabilities } from '@deepseek-ai/dsh-plugin-manager/types'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, remoteErrorOf } from '@deepseek-ai/dsh-typert-protocol'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface ResourceProtocolMap {
    /** One exact Session's current tool admission; no durable-history reconstruction. */
    'session-capabilities': PluginSessionCapabilities
  }
}

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    /** The capability resource address does not identify one Session. */
    'plugin-manager/invalid-capability-address': { readonly address: string }
    /** A capability request failed before a Host response arrived. */
    'plugin-manager/capability-read-failed': Record<string, never>
  }
}

/**
 * Read the explicitly addressed Session through the generated Remote face.
 * @param remote - the Host capability reader.
 * @returns an abortable resource provider; a new read query opens a fresh request.
 */
export function capabilityResourceProvider(remote: Pick<Context['remote']['pluginManager'], 'sessionCapabilities'>): ResourceProvider<'session-capabilities'> {
  return {
    protocol: 'session-capabilities',
    async *open(address, { signal }) {
      if (signal.aborted) return
      const url = new URL(address)
      const parts = url.pathname.split('/')
      let id: string | undefined
      try { id = parts.length === 2 ? decodeURIComponent(parts[1]!) : undefined }
      catch (_error) { /* A malformed encoded Session id is reported below. */ }
      if (!id) {
        yield { ok: false, error: new RemoteError('plugin-manager/invalid-capability-address', 'Select a Session to read its capabilities.', { address }) }
        return
      }
      try {
        yield await remote.sessionCapabilities(SessionId(id), signal)
      } catch (error) {
        if (!signal.aborted) yield { ok: false, error: remoteErrorOf(error)
          ?? new RemoteError('plugin-manager/capability-read-failed', error instanceof Error ? error.message : String(error), {}) }
      }
    },
  }
}
