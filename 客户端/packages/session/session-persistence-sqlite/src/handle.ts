/** One SQLite Session read channel or exclusive writer; teardown awaits admitted work. @module */
import { SessionHandleClosedError, SessionReadOnlyError, materializeAppendBatch } from '@deepseek-ai/dsh-session-persistence'
import type { SessionAccess, SessionHandle, SessionHandleAppendOptions, SessionHandleFlushOptions, SessionHandleReadOptions, SessionHandleReadResult } from '@deepseek-ai/dsh-session-persistence'
import type { SessionEvent, SessionHeader, SessionId, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionWriteLease } from './lease.ts'

/** Handle-facing database operations; the service owns the connection and transactions. */
export interface HandleStorage {
  /**
   * Read committed rows from one Session.
   * @param id - stored identity.
   * @param offset - inclusive event position.
   * @param length - maximum number of events.
   * @returns validated events with their ownership state.
   */
  read(id: SessionId, offset: number, length: number): SessionHandleReadResult
  /**
   * Commit an all-or-nothing consecutive batch.
   * @param id - stored identity.
   * @param events - complete batch.
   */
  append(id: SessionId, events: readonly SessionEvent[]): void
  /**
   * Materialize an empty created Session at its explicit durability barrier.
   * @param id - pending or already stored identity.
   */
  materialize(id: SessionId): void
  /**
   * Remove exact-handle bookkeeping after teardown.
   * @param handle - closed handle.
   */
  release(handle: SqliteSessionHandle): void
  /**
   * Report a failed live write or final drain.
   * @param error - original storage failure.
   * @param id - affected Session.
   */
  warn(error: unknown, id: SessionId): void
}

/** Per-Session channel with serialized writes and a retained live-write buffer. */
export class SqliteSessionHandle implements SessionHandle {
  private queue: Promise<void> = Promise.resolve()
  private closing: Promise<void> | undefined
  private buffered: SessionEvent[] = []
  private draining: Promise<void> | undefined

  constructor(
    private readonly storage: HandleStorage, readonly id: SessionId, readonly header: SessionHeader,
    readonly inheritedEventCount: SessionLogOffset, readonly access: SessionAccess, private readonly lease?: SessionWriteLease,
  ) {}

  async read(offset = 0, length = Number.MAX_SAFE_INTEGER, options?: SessionHandleReadOptions): Promise<SessionHandleReadResult> {
    this.assertOpen('read')
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 0) throw new TypeError('read offset and length must be non-negative safe integers')
    options?.signal?.throwIfAborted()
    return this.storage.read(this.id, offset, length)
  }
  async append(events: readonly SessionEvent[], options?: SessionHandleAppendOptions): Promise<void> {
    this.assertOpen('append')
    this.assertWritable('append')
    const batch = materializeAppendBatch(events)
    return this.serial(async () => { options?.signal?.throwIfAborted(); this.storage.append(this.id, batch) })
  }
  async flush(options?: SessionHandleFlushOptions): Promise<void> {
    this.assertOpen('flush')
    this.assertWritable('flush')
    return this.serial(async () => { options?.signal?.throwIfAborted(); this.drain(); this.storage.materialize(this.id) })
  }
  /**
   * Queue committed live events; a failed drain retains the complete uncommitted prefix.
   * @param event - immutable event accepted by the live Session.
   */
  enqueue(event: SessionEvent): void {
    if (this.closing !== undefined) { this.storage.warn(new SessionHandleClosedError(this.id, 'live append'), this.id); return }
    this.buffered.push(event)
    if (this.draining !== undefined) return
    this.draining = this.serial(async () => this.drain()).catch((error: unknown) => this.storage.warn(error, this.id)).finally(() => { this.draining = undefined })
  }
  private drain(): void {
    if (this.buffered.length === 0) return
    this.storage.append(this.id, this.buffered)
    this.buffered = []
  }
  close(): Promise<void> {
    return this.closing ??= this.serial(async () => {
      try { if (this.access === 'write') this.drain() } finally {
        try { await this.lease?.release() } finally { this.storage.release(this) }
      }
    })
  }
  async [Symbol.asyncDispose](): Promise<void> { await this.close() }
  private serial(operation: () => Promise<void>): Promise<void> {
    const pending = this.queue.then(operation)
    this.queue = pending.catch((_error: unknown) => {
      // The caller receives the failure; subsequent close still releases ownership.
    })
    return pending
  }
  private assertOpen(operation: string): void { if (this.closing !== undefined) throw new SessionHandleClosedError(this.id, operation) }
  private assertWritable(operation: string): void { if (this.access !== 'write') throw new SessionReadOnlyError(this.id, operation) }
}
