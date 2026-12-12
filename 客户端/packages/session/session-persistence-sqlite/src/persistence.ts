/** SQLite SessionPersistence implementation and non-mutating JSONL takeover. @module */
import type { Context } from '@deepseek-ai/cordis'
import type { DatabaseSync } from 'node:sqlite'
import { checkSessionLog, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { SessionEvent, SessionHeader, SessionId } from '@deepseek-ai/dsh-session'
import {
  assertContiguous, assertStoredId, assertVersion, materializeCreateHeader,
  SessionPersistence, SessionPersistenceRevision, SessionAlreadyExistsError, SessionAlreadyOwnedError,
  SessionPersistenceNotFoundError, SessionPersistenceCorruptionError, SessionFormatUnsupportedError, SessionHandleClosedError, validateStoredEvents,
} from '@deepseek-ai/dsh-session-persistence'
import type { SessionAccess, SessionHandle, SessionHandleReadResult, SessionPersistenceCreateOptions, SessionPersistenceOpenOptions, SessionPersistenceSnapshot, SessionPersistenceStatOptions, SessionPersistenceListOptions } from '@deepseek-ai/dsh-session-persistence'
import { SqliteSessionHandle } from './handle.ts'
import type { HandleStorage } from './handle.ts'
import { SessionWriteLease } from './lease.ts'
import { sessionDir } from './paths.ts'

interface StoredRow extends Record<string, import('node:sqlite').SQLOutputValue> { id: string; header: string; inherited_count: number; event_count: number }

/** Event-row storage provider; all writes commit synchronously in complete SQL transactions. */
export class SqliteSessionPersistence extends SessionPersistence {
  private readonly handles = new Set<SqliteSessionHandle>()
  private readonly writers = new Map<SessionId, SqliteSessionHandle | null>()
  private readonly operations = new Set<Promise<unknown>>()
  private readonly pending = new Map<SessionId, StoredRow>()
  private closing: Promise<void> | undefined
  private failure: AggregateError | undefined

  constructor(
    ctx: Context, resources: Context, private readonly root: string,
    private readonly db: DatabaseSync, private readonly legacy: SessionPersistence,
  ) {
    super(ctx)
    resources.on('session/event', (session, event) => { this.writers.get(session.id)?.enqueue(event) })
    resources.on('session/flush', session => this.writers.get(session.id)?.flush())
    resources.on('session/disposed', session => {
      const writer = this.writers.get(session.id)
      if (writer !== undefined && writer !== null) void writer.close().catch(error => this.warn(error, session.id))
    })
  }

  override create(header: SessionHeader, options: SessionPersistenceCreateOptions = {}): Promise<SessionHandle> {
    return this.track(async () => {
      options.signal?.throwIfAborted()
      const meta = materializeCreateHeader(header)
      assertVersion(meta)
      const inherited = SessionLogOffset(options.inheritedEventCount ?? 0)
      if (meta.isSeeded && options.inheritedEventCount === undefined) throw new TypeError('seeded Session requires inheritedEventCount')
      if (!meta.isSeeded && inherited !== 0) throw new TypeError('unseeded Session inheritedEventCount must be 0')
      if (this.row(meta.id) !== undefined || await this.legacy.stat(meta.id, options) !== undefined) throw new SessionAlreadyExistsError(meta.id)
      if (this.writers.has(meta.id)) throw new SessionAlreadyExistsError(meta.id)
      this.claim(meta.id)
      let lease: SessionWriteLease | undefined
      try {
        lease = await SessionWriteLease.acquire(sessionDir(this.root, meta.cwd, meta.id), meta.id)
        options.signal?.throwIfAborted()
        if (this.row(meta.id) !== undefined) throw new SessionAlreadyExistsError(meta.id)
        this.pending.set(meta.id, { id: meta.id, header: JSON.stringify(meta), inherited_count: inherited, event_count: 0 })
        return this.adopt(Object.freeze(meta), inherited, 'write', lease)
      } catch (error: unknown) {
        this.writers.delete(meta.id)
        await lease?.release()
        throw error
      }
    })
  }

  override open(id: SessionId, access: SessionAccess, options: SessionPersistenceOpenOptions = {}): Promise<SessionHandle> {
    return this.track(async () => {
      options.signal?.throwIfAborted()
      if (access === 'write') this.claim(id)
      let lease: SessionWriteLease | undefined
      try {
        let row = this.pending.get(id) ?? this.row(id)
        if (row === undefined) {
          const snapshot = await this.legacy.stat(id, options)
          if (snapshot === undefined) throw new SessionPersistenceNotFoundError(id)
          lease = await SessionWriteLease.acquire(sessionDir(this.root, snapshot.header.cwd, id), id)
          row = this.row(id)
          if (row === undefined) {
            const reader = await this.legacy.open(id, 'read', options)
            let read
            try { read = await reader.read(0, undefined, options) } finally { await reader.close() }
            options.signal?.throwIfAborted()
            const log = checkSessionLog(id, reader.header, read.events, reader.inheritedEventCount, read.eventState, this.ctx.get('sessions')?.messageProjections)
            this.transaction(() => {
              this.db.prepare('INSERT INTO sessions (id, header, inherited_count) VALUES (?, ?, ?)').run(id, JSON.stringify(log.header), log.inheritedEventCount)
              this.insert(id, log.events)
            })
            row = this.row(id)
          }
        }
        if (row === undefined) throw new SessionPersistenceNotFoundError(id)
        const meta = this.decodeHeader(id, row)
        if (access === 'write' && lease === undefined) lease = await SessionWriteLease.acquire(sessionDir(this.root, meta.cwd, id), id)
        options.signal?.throwIfAborted()
        this.read(id, 0, Number.MAX_SAFE_INTEGER)
        if (access === 'read') { await lease?.release(); lease = undefined }
        return this.adopt(meta, SessionLogOffset(row.inherited_count), access, lease)
      } catch (error: unknown) {
        if (access === 'write') this.writers.delete(id)
        await lease?.release()
        throw error
      }
    })
  }

  override async stat(id: SessionId, options?: SessionPersistenceStatOptions): Promise<SessionPersistenceSnapshot | undefined> {
    options?.signal?.throwIfAborted()
    this.assertHealthy()
    const row = this.pending.get(id) ?? this.row(id)
    if (row === undefined) return this.legacy.stat(id, options)
    return { header: this.decodeHeader(id, row), eventCount: row.event_count, formatStatus: 'current', revision: SessionPersistenceRevision(`${row.header}:${row.event_count}`) }
  }
  override async list(options?: SessionPersistenceListOptions): Promise<readonly SessionPersistenceSnapshot[]> {
    options?.signal?.throwIfAborted()
    this.assertHealthy()
    const rows = [...this.db.prepare('SELECT id, header, inherited_count, event_count FROM sessions').all() as StoredRow[], ...this.pending.values()]
    const snapshots = new Map<SessionId, SessionPersistenceSnapshot>()
    for (const snapshot of await this.legacy.list(options)) snapshots.set(snapshot.header.id, snapshot)
    for (const row of rows) {
      const meta = this.decodeHeader(row.id as SessionId, row)
      snapshots.set(meta.id, { header: meta, eventCount: row.event_count, formatStatus: 'current', revision: SessionPersistenceRevision(`${row.header}:${row.event_count}`) })
    }
    return [...snapshots.values()]
  }
  override async flush(): Promise<void> {
    this.assertHealthy()
    const settled = await Promise.allSettled([...this.writers.values()].filter(writer => writer !== null).map(writer => writer.flush()))
    const errors = settled.flatMap(item => item.status === 'rejected' && !(item.reason instanceof SessionHandleClosedError) ? [item.reason] : [])
    if (errors.length > 0) throw new AggregateError(errors, 'SQLite Session flush failed')
  }

  /**
   * Read only the requested event rows and validate required-event vocabulary.
   * @param id - stored identity.
   * @param offset - inclusive event position.
   * @param length - maximum event count.
   * @returns validated detached events.
   */
  read(id: SessionId, offset: number, length: number): SessionHandleReadResult {
    this.assertHealthy()
    const row = this.pending.get(id) ?? this.row(id)
    if (row === undefined) throw new SessionPersistenceNotFoundError(id)
    const meta = this.decodeHeader(id, row)
    const rows = this.db.prepare('SELECT event FROM events WHERE session_id = ? AND seq >= ? ORDER BY seq LIMIT ?').all(id, offset, length) as { event: string }[]
    try {
      const events = rows.map(row => JSON.parse(row.event) as SessionEvent)
      assertContiguous(id, events, Math.min(offset, row.event_count))
      if (events.length !== Math.min(length, Math.max(0, row.event_count - offset))) throw new Error('stored Session event rows are missing')
      validateStoredEvents(meta, events)
      return { events, eventState: 'detached' }
    } catch (error: unknown) {
      if (error instanceof SessionFormatUnsupportedError) throw error
      throw new SessionPersistenceCorruptionError(`SQLite Session "${id}" event rows failed validation`, { cause: error })
    }
  }
  /**
   * Atomically validate and append a complete contiguous batch.
   * @param id - stored identity.
   * @param events - immutable batch continuing the durable log.
   */
  append(id: SessionId, events: readonly SessionEvent[]): void {
    this.assertHealthy()
    const pending = this.pending.get(id)
    const row = pending ?? this.row(id)
    if (row === undefined) throw new SessionPersistenceNotFoundError(id)
    assertContiguous(id, events, row.event_count)
    if (events.length === 0) return
    this.transaction(() => {
      if (pending !== undefined) this.insertHeader(id, pending)
      const current = this.row(id)
      if (current === undefined) throw new SessionPersistenceNotFoundError(id)
      assertContiguous(id, events, current.event_count)
      this.insert(id, events)
    })
    this.pending.delete(id)
  }
  /**
   * Materialize a pending header without inventing an event.
   * @param id - pending or already stored identity.
   */
  materialize(id: SessionId): void {
    this.assertHealthy()
    const pending = this.pending.get(id)
    if (pending === undefined) return
    this.transaction(() => this.insertHeader(id, pending))
    this.pending.delete(id)
  }
  /**
   * Remove only bookkeeping for the exact closing handle.
   * @param handle - handle whose teardown completed.
   */
  release(handle: SqliteSessionHandle): void {
    this.handles.delete(handle)
    if (this.writers.get(handle.id) === handle) {
      this.writers.delete(handle.id)
      this.pending.delete(handle.id)
    }
  }
  /**
   * Report retained live writes and a retryable explicit checkpoint.
   * @param error - original storage failure.
   * @param id - affected Session.
   */
  warn(error: unknown, id: SessionId): void {
    const action = this.failure === undefined ? 'Retry an explicit checkpoint before closing' : 'Stop this provider and inspect the database before reopening'
    this.ctx.logger.warn(`SQLite Session "${id}": write or final drain failed; buffered data may not be durable. ${action}: ${String(error)}`)
  }
  /**
   * Await admitted opens, then close every handle before the database is released.
   * @returns after handles, leases and the database are released; rejects with all close failures.
   */
  close(): Promise<void> {
    return this.closing ??= (async () => {
      await Promise.allSettled([...this.operations])
      const results = await Promise.allSettled([...this.handles].map(handle => handle.close()))
      this.db.close()
      const errors = results.flatMap(result => result.status === 'rejected' ? [result.reason] : [])
      if (errors.length > 0) throw new AggregateError(errors, 'SQLite Session teardown failed')
    })()
  }
  private track<T>(operation: () => Promise<T>): Promise<T> {
    if (this.failure !== undefined) return Promise.reject(this.failure)
    if (this.closing !== undefined) return Promise.reject(new Error('SQLite Session provider is closing'))
    const pending = operation()
    this.operations.add(pending)
    void pending.finally(() => this.operations.delete(pending)).catch((_error: unknown) => {
      // The operation's caller receives its rejection.
    })
    return pending
  }
  private assertHealthy(): void { if (this.failure !== undefined) throw this.failure }
  private row(id: SessionId): StoredRow | undefined {
    this.assertHealthy()
    return this.db.prepare('SELECT id, header, inherited_count, event_count FROM sessions WHERE id = ?').get(id) as StoredRow | undefined
  }
  private decodeHeader(id: SessionId, row: StoredRow): SessionHeader {
    const meta = JSON.parse(row.header) as SessionHeader
    assertVersion(meta); assertStoredId(id, meta)
    return Object.freeze(meta)
  }
  private insertHeader(id: SessionId, pending: StoredRow): void {
    if (this.row(id) !== undefined) throw new SessionAlreadyExistsError(id)
    this.db.prepare('INSERT INTO sessions (id, header, inherited_count) VALUES (?, ?, ?)').run(id, pending.header, pending.inherited_count)
  }
  private insert(id: SessionId, events: readonly SessionEvent[]): void {
    const insert = this.db.prepare('INSERT INTO events (session_id, seq, type, time, data, event) VALUES (?, ?, ?, ?, ?, ?)')
    for (const event of events) insert.run(id, event.seq, event.type, event.time, JSON.stringify(event.data), JSON.stringify(event))
    this.db.prepare('UPDATE sessions SET event_count = event_count + ? WHERE id = ?').run(events.length, id)
  }
  private transaction(operation: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try { operation(); this.db.exec('COMMIT') } catch (error: unknown) {
      try { this.db.exec('ROLLBACK') } catch (rollback: unknown) {
        this.failure = new AggregateError([error, rollback], 'SQLite Session transaction outcome is unknown; stop this provider and inspect the database')
        throw this.failure
      }
      throw error
    }
  }
  private claim(id: SessionId): void {
    if (this.writers.has(id)) throw new SessionAlreadyOwnedError(id)
    this.writers.set(id, null)
  }
  private adopt(meta: SessionHeader, inherited: SessionLogOffset, access: SessionAccess, lease?: SessionWriteLease): SqliteSessionHandle {
    const storage: HandleStorage = this
    const handle = new SqliteSessionHandle(storage, meta.id, meta, inherited, access, lease)
    this.handles.add(handle)
    if (access === 'write') this.writers.set(meta.id, handle)
    return handle
  }
}
