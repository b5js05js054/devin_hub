/** Type-only Electron update declarations shared by the settings UI and Desktop compatibility checks. */

/** Classified failure copy selected by the Web locale without exposing raw updater diagnostics. */
export type DesktopUpdateFailureKind =
  | 'check'
  | 'check-network'
  | 'download'
  | 'download-network'
  | 'install'
  | 'install-network'
  | 'stop-failed'
  | 'tasks-changed'
  | 'tasks-unavailable'

/** Public semantic preload fields consumed by the settings row. */
export interface DesktopUpdatePresentation {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
}

/** Optional carrier API; it cannot select artifacts or authorize installation. */
export interface DesktopUpdateBridge {
  /** Absent in Web and Desktop carriers that do not expose feed preferences. */
  readonly channels?: DesktopChannelBridge
  status(): Promise<DesktopUpdatePresentation>
  open(): Promise<void>
  subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
}

/** Public feeds; selecting a feed cannot authorize installation or name an artifact. */
export type DesktopUpdateChannel = 'stable' | 'develop' | 'nightly'

/** Main-process preferences; a failure does not identify an applied channel. */
export type DesktopChannelStatus =
  | {
    readonly kind: 'ready'
    readonly channel: DesktopUpdateChannel
    readonly unlocked: boolean
    readonly configVersion: '0' | '1'
    readonly revision: number
  }
  | { readonly kind: 'error'; readonly reason: 'settings' | 'cleanup'; readonly revision: number }

/** Isolated shell preference API with no renderer-owned unlock, URL, or version input. */
export interface DesktopChannelBridge {
  /** @returns The shell's committed preferences, or a classified settings failure. */
  status(): Promise<DesktopChannelStatus>
  /**
   * @param channel - One public feed; Nightly confirmation belongs to the main process.
   * @returns The shell's commit result; rejection leaves the write outcome unknown and requires a status read.
   */
  select(channel: DesktopUpdateChannel): Promise<'applied' | 'unchanged' | 'cancelled'>
}

/** Shared carrier status for the account row and collapsed sidebar badge. */
export interface DesktopUpdateView {
  readonly presentation?: DesktopUpdatePresentation
  readonly failed: boolean
  readonly opening: boolean
}
