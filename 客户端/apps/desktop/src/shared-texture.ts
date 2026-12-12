/** Generic Desktop texture controls. Native presentation remains unavailable until the matching payload is delivered. */
import type { BrowserWindow } from 'electron'
import type { DesktopHostChannel } from './host-process.ts'

/** One runtime's texture controls; reset invalidates document work and dispose closes Host resources. */
export interface DesktopSharedTextures {
  readonly channel: DesktopHostChannel
  /** @param options - GPU loss also invalidates adapter discovery.
   * @returns After document work is invalidated; no native resources exist in this build. */
  reset(options?: { readonly gpuProcessGone?: boolean }): Promise<void>
  /** @returns After Host-owned work is closed; subsequent controls are unavailable until a new Host attaches. */
  dispose(): Promise<void>
  /** @param id - Main-issued transfer id.
   * @param result - Untrusted renderer import report, never a native handle. */
  rendererImported(id: number, result: unknown): void
  /** @param id - Main-issued transfer id whose GPU read completed. */
  rendererReleased(id: number): void
}

/**
 * Create the process carrier without enabling an optional preview plugin or loading native devices.
 * @param appPath - Application resource directory; no matching native payload is shipped yet.
 * @param window - Current product window; no frames are issued while native presentation is unavailable.
 * @returns Explicit unsupported controls with no native endpoints or fabricated write credits.
 */
export function createDesktopSharedTextures(appPath: string, window: () => BrowserWindow | undefined): DesktopSharedTextures {
  void appPath
  void window
  const channel: DesktopHostChannel = {
    attach(child, owner) {
      return (message) => {
        if (typeof message !== 'object' || message === null || !('type' in message) || message.type !== 'shared-texture') return false
        if (!('requestId' in message) || typeof message.requestId !== 'number' || !Number.isSafeInteger(message.requestId)
          || message.requestId < 1 || !('request' in message)) {
          owner.fail(new Error('dsh desktop host sent invalid shared-texture control'))
          child.kill('SIGTERM')
          return true
        }
        const { requestId, request } = message
        let reply: { type: 'shared-texture'; requestId: number; value: object } | { type: 'shared-texture'; requestId: number; error: string }
        if (owner.stopping() || child.pid === undefined) {
          reply = { type: 'shared-texture', requestId, error: 'Desktop shared textures are unavailable' }
        } else if (typeof request === 'object' && request !== null && 'op' in request && request.op === 'capabilities'
          && Object.keys(request).length === 1) {
          reply = { type: 'shared-texture', requestId, value: { supported: false, reason: 'native-payload-unavailable', pid: process.pid } }
        } else {
          reply = { type: 'shared-texture', requestId, error: 'Desktop shared textures are unavailable: native-payload-unavailable' }
        }
        if (child.connected) child.send(reply, (error) => { if (error !== null) owner.fail(error) })
        return true
      }
    },
  }
  return {
    channel,
    async reset() {},
    async dispose() {},
    rendererImported(_id, _result) { /* No native presentation ids have been issued. */ },
    rendererReleased(_id) { /* No native presentation ids have been issued. */ },
  }
}
