/** Persisted data owns its write handle but never owns a live Session or Agent. @module */
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { CheckSessionLogResult } from '@deepseek-ai/dsh-session'
import type { SessionHandle } from '@deepseek-ai/dsh-session-persistence'

/** Writable data with serialized pre-publication flush and idempotent close. */
export class PersistedSessionData extends ArraySessionData {
  private queue: Promise<void> = Promise.resolve()
  private closing: Promise<void> | undefined

  /**
   * @param log - validated data, transferred to this object.
   * @param handle - owned storage writer; omitted for memory-only data.
   * @param storedCount - prefix already written to that handle.
   */
  constructor(log: CheckSessionLogResult, private readonly handle?: SessionHandle, private storedCount = 0) { super(log) }

  override flush(): Promise<void> {
    if (this.closed) return Promise.reject(new Error(`session "${this.header.id}" data is closed`))
    return this.serial(async () => {
      if (this.handle === undefined) return
      const suffix = this.snapshotEvents(SessionLogOffset(this.storedCount))
      if (suffix.length > 0) await this.handle.append(suffix)
      this.storedCount += suffix.length
      await this.handle.flush()
    })
  }

  override close(): Promise<void> {
    this.closed = true
    return this.closing ??= this.serial(async () => { await this.handle?.close() })
  }

  private serial(operation: () => Promise<void>): Promise<void> {
    const pending = this.queue.then(operation)
    this.queue = pending.catch((_error: unknown) => {
      // The operation's caller owns the failure; close must still release its handle.
    })
    return pending
  }
}
