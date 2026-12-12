/** Provider for Session data over the mounted persistence backend; read opens publish nothing. @module */
import { checkSessionLog, interruptedTurnClosers, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import { ReadonlyArraySessionData, SessionDataService } from '@deepseek-ai/dsh-session-data'
import type { ReadonlySessionData, SessionData, SessionDataCreateOptions, SessionDataOpenOptions } from '@deepseek-ai/dsh-session-data'
import { SessionPersistenceNotFoundError } from '@deepseek-ai/dsh-session-persistence'
import type { SessionHandle } from '@deepseek-ai/dsh-session-persistence'
import { PersistedSessionData } from './data.ts'

/** A stored-data validation failure; storage remains unchanged and no handle stays open. */
export class SessionDataCorruptError extends Error {
  readonly code = 'SESSION_DATA_CORRUPT'
  /** @param cause - invalid decoded data. */
  constructor(cause: unknown) {
    super('Stored Session data failed validation; inspect the source log before resuming.', { cause })
    this.name = 'SessionDataCorruptError'
  }
}

/** Supplies ctx.sessionData; persistence is resolved from the calling domain at each operation. */
export class PersistedSessionDataService extends SessionDataService {
  override async create(header: SessionHeader, options: SessionDataCreateOptions = {}): Promise<SessionData> {
    options.signal?.throwIfAborted()
    const log = checkSessionLog(header.id, header, options.seed, options.inheritedEventCount, 'snapshot', this.ctx.get('sessions')?.messageProjections)
    const persistence = this.ctx.get('sessionPersistence')
    const handle = persistence === undefined ? undefined : await persistence.create(log.header, {
      inheritedEventCount: log.inheritedEventCount, ...options.signal === undefined ? {} : { signal: options.signal },
    })
    return new PersistedSessionData(log, handle)
  }

  open(id: SessionId, options: SessionDataOpenOptions & { mode: 'read' }): Promise<ReadonlySessionData>
  open(id: SessionId, options: SessionDataOpenOptions & { mode: 'write' }): Promise<SessionData>
  async open(id: SessionId, options: SessionDataOpenOptions): Promise<ReadonlySessionData> {
    const persistence = this.ctx.get('sessionPersistence')
    if (persistence === undefined) throw new SessionPersistenceNotFoundError(id)
    const request = options.signal === undefined ? {} : { signal: options.signal }
    const handle = await persistence.open(id, options.mode, request)
    try {
      const read = await handle.read(0, undefined, request)
      options.signal?.throwIfAborted()
      const storedCount = read.events.length
      const events = [...read.events, ...interruptedTurnClosers(read.events)]
      let log
      try {
        log = checkSessionLog(id, handle.header, events, handle.inheritedEventCount, read.eventState, this.ctx.get('sessions')?.messageProjections)
      } catch (error: unknown) { throw new SessionDataCorruptError(error) }
      if (options.mode === 'write') {
        return new PersistedSessionData(log, handle, storedCount)
      }
      await handle.close()
      return new ReadonlyStoredSessionData(log, SessionLogOffset(storedCount))
    } catch (error: unknown) {
      await closeAfterFailure(handle, error)
      throw error
    }
  }
}

/** Read snapshot carries the stored prefix count independently of in-memory repair. */
class ReadonlyStoredSessionData extends ReadonlyArraySessionData {
  constructor(log: ConstructorParameters<typeof ReadonlyArraySessionData>[0], readonly persistedEventCount: SessionLogOffset) { super(log) }
}

/** Keep the primary failure and report a release failure rather than silently claiming cleanup. */
async function closeAfterFailure(handle: SessionHandle, failure: unknown): Promise<void> {
  try { await handle.close() } catch (closeError: unknown) {
    throw new AggregateError([failure, closeError], `session "${handle.id}": data open and handle release both failed`)
  }
}

export default PersistedSessionDataService
