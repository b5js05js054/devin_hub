/** Structural Session data inputs; storage providers own I/O and lifetime. @module */
import type { SessionEvent, SessionHeader, SessionLogOffset } from './types.ts'

/** Read-only event data, independent of a live Agent or store membership. */
export interface ReadonlySessionDataSource {
  /** Immutable creation metadata. */
  readonly header: SessionHeader
  /** Exact fork-inherited prefix length. */
  readonly inheritedEventCount: SessionLogOffset
  /** Next event position. */
  readonly seq: SessionLogOffset
  /** Whether the log is empty. */
  readonly isEmpty: boolean
  /**
   * Capture one immutable half-open event range.
   * @param fromSeq - inclusive start, default 0.
   * @param toSeqExclusive - exclusive end, default current end.
   * @returns events captured before this call returns its promise.
   */
  readEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): Promise<readonly SessionEvent[]>
  /**
   * Synchronous snapshot used while constructing a Session.
   * @param fromSeq - inclusive start, default 0.
   * @param toSeqExclusive - exclusive end, default current end.
   * @returns immutable events; later appends do not change the array.
   */
  snapshotEvents(fromSeq?: SessionLogOffset, toSeqExclusive?: SessionLogOffset): readonly SessionEvent[]
}

/** Writable data supplied to the existing nominal Session class. */
export interface SessionDataSource extends ReadonlySessionDataSource {
  /**
   * Commit already validated immutable events without I/O; reject before changing data on failure.
   * @param events - contiguous events continuing the data's log.
   */
  append(events: readonly SessionEvent[]): void
  /**
   * Return the same live read-only view on every call.
   * @returns a view without mutation or close methods.
   */
  readonlyView(): ReadonlySessionDataSource
  /** Persist buffered events before store publication; live routing belongs to the backend. */
  flush(): Promise<void>
  /** Release owned storage after the Session lifecycle finishes; idempotent. */
  close(): Promise<void>
}

/** Whether construction starts a new lifecycle or resumes stored data. */
export interface SessionConstructionOptions {
  /** Creation owns its inherited marker; restore appends a resume marker when needed. */
  readonly mode: 'create' | 'restore'
}
