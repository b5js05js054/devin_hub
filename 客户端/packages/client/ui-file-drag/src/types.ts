/** Source-owned file drag commands; no filesystem path is a native read capability. */
/** Original data read again under the source owner's authorization. */
export interface FileDragSource { readonly name?: string; readonly mediaType: string; readonly read: (signal: AbortSignal) => Promise<Blob> }
/** A preparation owns its bytes until release. */
export interface PreparedFileDrag {
  /** @param transfer - browser drag payload. @param source - DOM source retained until dragend. @returns whether HTML drag should continue; false for native startup. */
  start(transfer: DataTransfer, source: HTMLElement): boolean
  /** Release an unused preparation. */
  release(): void
}
/** Window-local original file transfer service. */
export interface FileDragService {
  readonly native: boolean
  /** @param source - authorized original reader. @param signal - source lifetime. @returns prepared synchronous startup. */
  prepare(source: FileDragSource, signal: AbortSignal): Promise<PreparedFileDrag>
  /** @param transfer - application-local browser token. @returns current original file only for this service instance. */
  read(transfer: DataTransfer): File | undefined
  /** Show localized recovery guidance. */
  reportFailure(): void
}
