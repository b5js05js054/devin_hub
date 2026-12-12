/** Optional Host shared-texture provider and service definition; ordinary Hosts allocate no native resources. */
import type { Context } from '@deepseek-ai/cordis'
import { DesktopSharedTexture } from './host/provider.ts'

export { SharedTexture } from './host/service.ts'
export type { SharedTextureCapabilities, SharedTextureClaim, SharedTextureNativeSink, SharedTextureService } from './host/service.ts'

/** Loader identity of the explicitly enabled shared-texture plugin. */
export const name = 'shared-texture'

/**
 * Provide shared textures only when Desktop supplies its app-owned controls. Receiver availability remains independent.
 * @param ctx - Plugin scope; provider disposal closes owned native connections without closing the carrier.
 */
export function apply(ctx: Context): void {
  ctx.inject(['desktopTextureTransport'], (scope) => { new DesktopSharedTexture(scope) })
}
