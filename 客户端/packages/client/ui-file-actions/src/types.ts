/** Original-byte commands and trusted Desktop adapters. */

/** Original content; a read callback owns authorization and takes precedence over the URL. */
export interface FileActionSource {
  readonly url: string
  readonly name?: string
  readonly mediaType?: string
  readonly read?: (signal: AbortSignal) => Promise<Blob>
}

/** Browser download requests do not imply a completed destination path. */
export type FileSaveResult = { readonly status: 'cancelled' }
  | { readonly status: 'requested' }
  | { readonly status: 'saved'; readonly path: string }

/** Bytes come from an authorized reader; native IPC never reads renderer paths. */
export interface DesktopFileActions {
  /** @param request - original bytes and destination policy. @returns native completion or cancellation. */
  save(this: void, request: {
    bytes: Uint8Array
    name?: string
    mediaType: string
    mode: 'download' | 'saveAs'
  }): Promise<FileSaveResult>
  /** @param path - destination previously saved by this window. @returns after opening its parent location. */
  reveal(this: void, path: string): Promise<void>
}

/** Shared file commands, independent of the source renderer. */
export interface FileActions {
  readonly canSaveAs: boolean
  /**
   * @param source - original content, never a thumbnail.
   * @param mode - destination policy.
   * @param signal - source-owner cancellation.
   * @returns save outcome.
   */
  save(source: FileActionSource, mode: 'download' | 'saveAs', signal?: AbortSignal): Promise<FileSaveResult>
  /** @param source - encoded original image. @param signal - source lifetime. @returns when a PNG is on the clipboard. */
  copyImage(source: FileActionSource, signal?: AbortSignal): Promise<void>
  /** @param path - a saved destination, checked again by Desktop. @returns when revealed. */
  reveal(path: string): Promise<void>
}
