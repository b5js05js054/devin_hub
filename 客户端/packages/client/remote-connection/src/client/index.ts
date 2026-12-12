/** Optional browser settings and owner approvals for the generated Remote connection namespace. */
import type { Context } from '@deepseek-ai/cordis'
import remoteConnectionRemote from '@deepseek-ai/dsh-client-remote-connection/remote'
import { mountRemoteConnection } from './mount.ts'
import type { RemoteConnectionLocaleKey } from './locales.ts'

export { inject } from './mount.ts'
export type { RemoteConnectionContentProps, RemoteConnectionExtensionProps } from './slots.ts'
export type { RemoteConnectionState } from './remote-connection-controller.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Browser settings, QR status, and pairing approval copy. */
    remoteConnection: RemoteConnectionLocaleKey
  }
}

/**
 * Activate the optional browser settings with its actual generated Host contribution.
 * @param ctx - Client Loader context.
 * @returns complete UI and Remote disposer.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  return await mountRemoteConnection(ctx, remoteConnectionRemote)
}
