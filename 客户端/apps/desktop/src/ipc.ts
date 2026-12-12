/** Typed preload operations exposed only by the Electron shell. */

import type { DesktopKeyboardApi, DesktopShortcutsApi } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import type { IpcMainInvokeEvent } from 'electron'
import type { DesktopFileActions } from '@deepseek-ai/dsh-client-ui-file-actions/types'
import type { DesktopFileDrag } from '@deepseek-ai/dsh-util-file-drag'
import type { DesktopBrowserBridge } from '@deepseek-ai/dsh-client-ui-sidebar-browser/types'

/** IPC channel names kept private to the desktop application bundle. */
export const DESKTOP_IPC = {
  shortcutsInput: 'dsh-desktop:shortcuts-input',
  shortcutsCloseWindow: 'dsh-desktop:shortcuts-close-window',
  shortcutsGet: 'dsh-desktop:shortcuts-get',
  shortcutsEdit: 'dsh-desktop:shortcuts-edit',
  shortcutsChanged: 'dsh-desktop:shortcuts-changed',
  shortcutsRecording: 'dsh-desktop:shortcuts-recording',
  boot: 'dsh-desktop:boot',
  enterWorkspace: 'dsh-desktop:enter-workspace',
  onboardingActive: 'dsh-desktop:onboarding-active',
  onboardingApiKey: 'dsh-desktop:onboarding-api-key',
  bootFailed: 'dsh-desktop:boot-failed',
  browserAcquire: 'dsh-desktop:browser-acquire',
  browserRelease: 'dsh-desktop:browser-release',
  browserDebug: 'dsh-desktop:browser-debug',
  browserAgentAuthorize: 'dsh-desktop:browser-agent-authorize',
  browserAgentStop: 'dsh-desktop:browser-agent-stop',
  browserAgentStatus: 'dsh-desktop:browser-agent-status',
  browserAgentRun: 'dsh-desktop:browser-agent-run',
  browserAgentCancel: 'dsh-desktop:browser-agent-cancel',
  browserOpenRequested: 'dsh-desktop:browser-open-requested',
  directoryPick: 'dsh-desktop:directory-pick',
  promptFilesPick: 'dsh-desktop:prompt-files-pick',
  fileSave: 'dsh-desktop:file-save',
  fileReveal: 'dsh-desktop:file-reveal',
  fileDragPrepare: 'dsh-desktop:file-drag-prepare',
  fileDragCancel: 'dsh-desktop:file-drag-cancel',
  fileDragStart: 'dsh-desktop:file-drag-start',
  fileDragRelease: 'dsh-desktop:file-drag-release',
  deviceInfo: 'dsh-desktop:device-info',
  localeBootstrap: 'dsh-desktop:locale-bootstrap',
  localeChanged: 'dsh-desktop:locale-changed',
  sharedTexture: 'dsh-desktop:shared-texture',
  sharedTextureImported: 'dsh-desktop:shared-texture-imported',
  sharedTextureReleased: 'dsh-desktop:shared-texture-released',
  updatesChannelStatus: 'dsh-desktop:updates-channel-status',
  updatesChannelSelect: 'dsh-desktop:updates-channel-select',
  updatesStatus: 'dsh-desktop:updates-status',
  updatesOpen: 'dsh-desktop:updates-open',
  updatesPresentation: 'dsh-desktop:updates-presentation',
  nativeThemeSet: 'dsh-desktop:native-theme-set',
  windowFullscreen: 'dsh-desktop:window-fullscreen',
  windowsAppearance: 'dsh-desktop:windows-appearance',
  windowsMenu: 'dsh-desktop:windows-menu',
} as const

/** Desktop release update state rendered by desktop-owned UI. */
export type DesktopUpdatePreparationFailureKind = 'stop-failed' | 'tasks-changed' | 'tasks-unavailable'

export interface DesktopUpdateState {
  readonly phase: 'idle' | 'checking' | 'available' | 'downloading' | 'verifying' | 'installing' | 'ready' | 'error'
  readonly version?: string
  readonly message?: string
  /** Main-owned diagnostics without subprocess output or credentials; hidden until expanded. */
  readonly technicalDetails?: string
  readonly percent?: number
  readonly failedOperation?: 'check' | 'download' | 'install'
  /** Main-owned preparation cause; UI wording is selected by the active locale. */
  readonly preparationFailure?: DesktopUpdatePreparationFailureKind
}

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

/** Semantic status content; actions open main-process confirmation dialogs only. */
export interface DesktopUpdatePresentation {
  readonly phase: DesktopUpdateState['phase']
  readonly version?: string
  readonly percent?: number
  readonly failure?: DesktopUpdateFailureKind
}

/** Read-only preview of one file selected in the native dialog. Only its basename crosses IPC. */
export type DesktopPromptFileResult =
  | { readonly kind: 'selected'; readonly name: string; readonly text: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'error'; readonly code: 'invalid-file' | 'too-large' | 'unavailable' }

/** Borrowed renderer frame; release only after all consuming GPU work has completed. */
export interface DesktopTextureLease {
  readonly frame: VideoFrame
  readonly metadata: unknown
  release(): void
}

/** Product-document texture consumption; removing a listener does not release its delivered leases. */
export interface DesktopTextures {
  /** @param listener - Single consuming owner of each frame.
   * @returns Disposer that prevents future delivery without ending existing leases. */
  onFrame(listener: (lease: DesktopTextureLease) => void): () => void
}

/** Public feed preferences; the main process alone grants Nightly eligibility. */
export type DesktopUpdateChannelStatus =
  | { readonly kind: 'ready'; readonly channel: 'stable' | 'develop' | 'nightly'; readonly unlocked: boolean; readonly configVersion: '0' | '1'; readonly revision: number }
  | { readonly kind: 'error'; readonly reason: 'settings' | 'cleanup'; readonly revision: number }

/** Product documents cannot supply update versions, package URLs, or installation authorization. */
export interface DshDesktopProductApi {
  readonly protocolVersion: 1
  readonly browser: DesktopBrowserBridge
  readonly fileActions: DesktopFileActions
  readonly fileDrag: DesktopFileDrag
  readonly textures: DesktopTextures
  readonly promptFiles: {
    /** @returns The native selection, cancellation, or a classified read failure. */
    pick(): Promise<DesktopPromptFileResult>
  }
  readonly keyboard: DesktopKeyboardApi
  readonly shortcuts: DesktopShortcutsApi
  /**
   * Local machine description for the feedback questionnaire.
   * @returns `name=value` fields separated by `; `, with no hostname, user name, or serial number.
   */
  deviceInfo(): Promise<string>
  readonly updates: {
    readonly channels: {
      /** @returns Applied feed preferences without settings contents or diagnostics. */
      status(): Promise<DesktopUpdateChannelStatus>
      /** @param channel - Public feed selection; Nightly requires main-owned native confirmation.
       * @returns The committed selection result, or cancellation without mutation. */
      select(channel: 'stable' | 'develop' | 'nightly'): Promise<'applied' | 'unchanged' | 'cancelled'>
    }
    status(): Promise<DesktopUpdatePresentation>
    open(): Promise<void>
    subscribe(listener: (state: DesktopUpdatePresentation) => void): () => void
  }
}

/** Scheme of Desktop-owned application documents. */
export const SCHEME = 'dsh-app'

/**
 * Reject IPC outside the allowed Desktop document origins.
 * @param event - IPC caller whose frame URL supplies the origin.
 * @param hostnames - Desktop document hosts allowed for this operation.
 */
export function assertDesktopSender(event: Pick<IpcMainInvokeEvent, 'senderFrame'>, hostnames: readonly string[]): void {
  const senderFrame = event.senderFrame
  if (senderFrame === null) throw new Error('dsh desktop: rejected IPC without a sender frame')
  const url = new URL(senderFrame.url)
  if (url.protocol !== `${SCHEME}:` || !hostnames.includes(url.hostname)) {
    throw new Error('dsh desktop: rejected IPC from an unowned renderer')
  }
}
