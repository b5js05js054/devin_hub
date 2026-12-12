/** Product-document texture imports; only Electron transfer descriptors cross this private renderer channel. */
import { sharedTexture } from 'electron'
import { DESKTOP_IPC, type DesktopTextureLease, type DesktopTextures } from '../ipc.ts'

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseTransfer(value: unknown): Electron.SharedTextureTransfer | undefined {
  if (!record(value) || !record(value.codedSize) || !record(value.visibleRect)) return undefined
  const { transfer, syncToken, pixelFormat, timestamp } = value
  const { width, height } = value.codedSize
  const { x, y, width: visibleWidth, height: visibleHeight } = value.visibleRect
  if (typeof transfer !== 'string' || typeof syncToken !== 'string' || typeof pixelFormat !== 'string'
    || typeof timestamp !== 'number' || typeof width !== 'number' || typeof height !== 'number'
    || typeof x !== 'number' || typeof y !== 'number' || typeof visibleWidth !== 'number' || typeof visibleHeight !== 'number') return undefined
  return {
    transfer, syncToken, pixelFormat, timestamp, codedSize: { width, height },
    visibleRect: { x, y, width: visibleWidth, height: visibleHeight },
  }
}

/** Narrow private preload IPC endpoint; never exposed to page scripts. */
export interface DesktopTextureRendererIpc {
  on(channel: string, listener: (event: unknown, value: unknown) => void): unknown
  send(channel: string, ...args: unknown[]): void
}

/**
 * Register the document's single frame consumer without importing optional plugin code.
 * @param ipc - Private Electron preload endpoint.
 * @returns Consumer registration; no-consumer transfers are refused before import and leases await GPU release.
 */
export function createDesktopTextures(ipc: DesktopTextureRendererIpc): DesktopTextures {
  let listener: ((lease: DesktopTextureLease) => void) | undefined
  ipc.on(DESKTOP_IPC.sharedTexture, (_event, message) => {
    if (!record(message) || typeof message.id !== 'number' || !Number.isSafeInteger(message.id) || message.id < 1) return
    const { id } = message
    const refuse = (error: string, invalidated = false): void => {
      ipc.send(DESKTOP_IPC.sharedTextureImported, id, { error, ...invalidated ? { invalidated: true } : {} })
    }
    const transfer = parseTransfer(message.transfer)
    if (transfer === undefined || typeof message.metadata !== 'string') { refuse('Invalid shared-texture transfer'); return }
    let metadata: unknown
    try { metadata = message.metadata === '' ? null : JSON.parse(message.metadata) } catch (_invalidJson) {
      refuse('Shared-texture metadata is not valid JSON')
      return
    }
    const consumer = listener
    if (consumer === undefined) { refuse('Shared textures have no consumer'); return }
    let imported: Electron.SharedTextureImportedSubtle | undefined
    try {
      imported = sharedTexture.subtle.finishTransferSharedTexture(transfer)
      ipc.send(DESKTOP_IPC.sharedTextureImported, id, imported.getFrameCreationSyncToken())
    } catch (error) {
      try { refuse(error instanceof Error ? error.message : String(error), imported !== undefined) } finally { imported?.release() }
      return
    }
    const texture = imported
    let frame: VideoFrame | undefined
    let released = false
    const release = (): void => {
      if (released) return
      released = true
      try {
        frame?.close()
        texture.release(() => { ipc.send(DESKTOP_IPC.sharedTextureReleased, id) })
      } catch (error) {
        refuse(error instanceof Error ? error.message : String(error), true)
      }
    }
    try {
      frame = texture.getVideoFrame()
      consumer({ frame, metadata, release })
    } catch (error) {
      release()
      console.error('Desktop shared-texture consumer failed', error)
    }
  })
  return {
    onFrame(next) {
      if (listener !== undefined) throw new Error('Shared textures already have a consumer')
      listener = next
      return () => { if (listener === next) listener = undefined }
    },
  }
}
