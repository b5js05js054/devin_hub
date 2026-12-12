/** Session data independent of live Session publication and Agent construction. @module */
import { Context, Service } from '@deepseek-ai/cordis'
import { SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { CheckSessionLogResult, ReadonlySessionDataSource, SessionDataSource, SessionEvent, SessionHeader, SessionId, SessionSeq } from '@deepseek-ai/dsh-session'

/** A pure incremental state fold, identified by this definition object's identity. */
export interface SessionStateDefinition<K extends string, S> {
  /** Name of the derived state. */
  readonly key: K
  /**
   * Initialize a fold for an empty log.
   * @param header - immutable metadata.
   * @param inheritedEventCount - exact inherited cut.
   * @returns initial state owned by the fold.
   */
  readonly init: (header: SessionHeader, inheritedEventCount: SessionLogOffset) => S
  /**
   * Advance the fold by one accepted event.
   * @param state - state before the event.
   * @param event - next accepted event.
   * @returns state after the event; consumers must not mutate it.
   */
  readonly apply: (state: S, event: SessionEvent) => S
}

/** Read-only data, safe to hold without keeping a live Agent or write handle. */
export interface ReadonlySessionData extends ReadonlySessionDataSource {
  /** Stored event count before read-time interrupted-turn repair; absent on writable data. */
  readonly persistedEventCount?: SessionLogOffset
  /**
   * Read one exact event for transitional projection consumers.
   * @param seq - event position.
   * @returns event, or undefined beyond the log.
   */
  eventAt(seq: SessionSeq): SessionEvent | undefined
  /**
   * Fold only events not previously evaluated with this definition object.
   * @param definition - pure state initializer and transition.
   * @returns the shared fold result; treat it as read-only.
   */
  evaluateState<S>(definition: SessionStateDefinition<string, S>): S
}

/** Writable data, owned until close and mutated exclusively through its Session after construction. */
export interface SessionData extends ReadonlySessionData, SessionDataSource {
  /**
   * Return the same forwarding read-only view for this data lifetime.
   * @returns a view that remains readable after close and exposes no mutation methods.
   */
  readonlyView(): ReadonlySessionData
}

/** Read opens never take write ownership; write opens own their handle until close. */
export interface SessionDataOpenOptions {
  /** Required storage access. */
  readonly mode: 'read' | 'write'
  /** Optional cancellation forwarded to persistence. */
  readonly signal?: AbortSignal
}

/** Initial data passed to the data provider. */
export interface SessionDataCreateOptions {
  /** Borrowed initial events, contiguous from zero; omitted means empty. */
  readonly seed?: readonly SessionEvent[]
  /** Exact inherited prefix, required for a seeded header. */
  readonly inheritedEventCount?: SessionLogOffset
  /** Optional cancellation forwarded to persistence. */
  readonly signal?: AbortSignal
}

declare module '@deepseek-ai/cordis' {
  interface Context { sessionData: SessionDataService }
}

/** Service Definition for constructing data without publishing a Session or creating an Agent. */
export abstract class SessionDataService extends Service {
  constructor(ctx: Context) { super(ctx, 'sessionData') }
  /**
   * Create writable data; the caller owns its close.
   * @param header - complete current-format metadata.
   * @param options - initial events, inherited cut and cancellation.
   * @returns data that has not been published as a Session.
   */
  abstract create(header: SessionHeader, options?: SessionDataCreateOptions): Promise<SessionData>
  /**
   * Open stored data without constructing a Session.
   * @param id - stored identity.
   * @param options - read snapshot or owned writer and optional cancellation.
   * @returns immutable snapshot or writable data as requested.
   */
  abstract open(id: SessionId, options: SessionDataOpenOptions & { mode: 'read' }): Promise<ReadonlySessionData>
  abstract open(id: SessionId, options: SessionDataOpenOptions & { mode: 'write' }): Promise<SessionData>
}

/** Immutable array data; no storage handle or live Session is created. */
export class ReadonlyArraySessionData implements ReadonlySessionData {
  readonly header: SessionHeader
  readonly inheritedEventCount: SessionLogOffset
  protected readonly events: SessionEvent[]
  private snapshot: readonly SessionEvent[] | undefined
  private readonly folds = new WeakMap<object, { seq: number; state: unknown }>()

  /** @param log - validated data whose event array is transferred to this instance. */
  constructor(log: CheckSessionLogResult) {
    this.header = log.header
    this.inheritedEventCount = log.inheritedEventCount
    this.events = log.events
  }

  get seq(): SessionLogOffset { return SessionLogOffset(this.events.length) }
  get isEmpty(): boolean { return this.events.length === 0 }
  eventAt(seq: SessionSeq): SessionEvent | undefined { return this.events[seq] }
  snapshotEvents(from: SessionLogOffset = SessionLogOffset(0), to: SessionLogOffset = this.seq): readonly SessionEvent[] {
    if (from === 0 && to === this.seq) return this.snapshot ??= Object.freeze([...this.events])
    return Object.freeze(this.events.slice(from, to))
  }
  readEvents(from?: SessionLogOffset, to?: SessionLogOffset): Promise<readonly SessionEvent[]> {
    return Promise.resolve(this.snapshotEvents(from, to))
  }
  evaluateState<S>(definition: SessionStateDefinition<string, S>): S {
    const fold = this.folds.get(definition) ?? { seq: 0, state: definition.init(this.header, this.inheritedEventCount) }
    let state = fold.state as S
    for (const event of this.events.slice(fold.seq)) state = definition.apply(state, event)
    this.folds.set(definition, { seq: this.events.length, state })
    return state
  }
  /**
   * Accept trusted Session commits; subclasses enforce their mutation lifetime.
   * @param events - immutable consecutive events continuing this log.
   */
  protected accept(events: readonly SessionEvent[]): void {
    for (const [index, event] of events.entries()) {
      if (event.seq !== this.events.length + index) throw new Error(`session data append seq mismatch: expected ${this.events.length + index}, got ${event.seq}`)
    }
    for (const event of events) this.events.push(event)
    this.snapshot = undefined
  }
}

/** In-memory writable data whose cached read-only view remains readable after close. */
export class ArraySessionData extends ReadonlyArraySessionData implements SessionData {
  protected closed = false
  private view: ReadonlySessionData | undefined

  /** @param log - validated data whose event array is transferred to this instance. */
  constructor(log: CheckSessionLogResult) { super(log) }

  /**
   * Commit validated immutable events before Session publication.
   * @param events - consecutive events at the next sequence positions.
   * @throws when data is closed or a sequence does not continue its log.
   */
  append(events: readonly SessionEvent[]): void {
    if (this.closed) throw new Error(`session "${this.header.id}" data is closed`)
    this.accept(events)
  }
  /** @returns an already resolved barrier; array data owns no storage. */
  flush(): Promise<void> { return Promise.resolve() }
  /** @returns after disabling further writes; existing read views stay available. */
  close(): Promise<void> { this.closed = true; return Promise.resolve() }
  /** @returns the cached forwarding view, without close, flush or append methods. */
  readonlyView(): ReadonlySessionData {
    const data = this
    return this.view ??= Object.freeze({
      header: this.header, inheritedEventCount: this.inheritedEventCount,
      get seq() { return data.seq }, get isEmpty() { return data.isEmpty },
      readEvents: (from?: SessionLogOffset, to?: SessionLogOffset) => data.readEvents(from, to),
      snapshotEvents: (from?: SessionLogOffset, to?: SessionLogOffset) => data.snapshotEvents(from, to),
      eventAt: (seq: SessionSeq) => data.eventAt(seq),
      evaluateState: <S>(definition: SessionStateDefinition<string, S>) => data.evaluateState(definition),
    })
  }
}
