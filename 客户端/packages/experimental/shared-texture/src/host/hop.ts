/** Loads only the Main-advertised native hop; no fallback addon or JavaScript texture implementation exists. */
import { createRequire } from 'node:module'
import type { SharedTextureNativeSink } from './service.ts'

interface HopNative {
  connect(endpoint: string, onEvent: (event: { type: 'disconnected' }) => void): { native: object; sink: object }
  close(native: object): void
}

/** A connection owns its sink until close or native loss; either outcome invalidates unsettled frames. */
export interface HopConnection {
  readonly sink: SharedTextureNativeSink
  close(): void
}

/** The native hop creates and owns same-process sink objects, not serializable credentials. */
export interface HopAddon {
  connect(endpoint: string, onDisconnect: () => void): HopConnection
}

/**
 * Load the addon provided by Main after capability validation.
 * @param path - Absolute addon file from the private Desktop transport.
 * @returns Native connection operations; missing or incompatible addons throw without a fallback.
 */
export function loadSharedTextureHop(path: string): HopAddon {
  const addon = createRequire(import.meta.url)(path) as HopNative
  return {
    connect(endpoint, onDisconnect) {
      let closed = false
      let connection: ReturnType<HopNative['connect']> | undefined = undefined
      const opened = addon.connect(endpoint, () => {
        if (closed) return
        closed = true
        try { if (connection !== undefined) addon.close(connection.native) } finally { onDisconnect() }
      })
      connection = opened
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- A native callback can disconnect during connect.
      if (closed) {
        addon.close(opened.native)
        throw new Error('Desktop shared-texture hop disconnected while connecting')
      }
      return {
        // The addon supplies a napi_external implementing dsh_shared_texture_sink_v2.
        sink: opened.sink as SharedTextureNativeSink,
        close() {
          if (closed) return
          closed = true
          addon.close(opened.native)
        },
      }
    },
  }
}
