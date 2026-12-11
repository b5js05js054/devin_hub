/** Live Session projections and owner reading state with reconnect baselines. */

import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { Deque } from '@deepseek-ai/dsh-deque'
import type { Session, SessionId } from '@deepseek-ai/dsh-session'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { hasApiSessionSubagentOwner } from './agent.ts'
import type {
  SessionControlBaseline,
  SessionControlFrame,
  SessionProjectionBaseline,
  SessionProjectionValues,
  SessionReadingRequest,
  SessionReadingRevision,
  SessionReadingState,
} from './types.ts'

/** Owns the Host-wide Session control stream. */
export class SessionControlController {
  private readonly streams = new Map<ControlQueue, boolean>()
  private readonly reading = new Map<SessionId, SessionReadingState>()
  private readonly lifetime = new AbortController()

  /** @param ctx - Host context carrying live Agent, Session, and projection services. */
  constructor(private readonly ctx: Context) {
    ctx.sessionProjections.onChanged((session, key, value, seq) => {
      this.broadcast({
        type: 'projection',
        sessionId: session.id,
        key,
        value: value as JsonValue,
        seq,
      })
    })
    ctx.on('session/event', (session, event) => {
      if (event.type !== 'turn/end' || event.data.reason.kind === 'forked'
        || hasApiSessionSubagentOwner(ctx, session, ctx.agents.get(session.id))) return
      const previous = this.reading.get(session.id)
      this.publishReading({
        sessionId: session.id,
        completedSeq: event.seq,
        readSeq: previous?.readSeq ?? null,
        manualUnread: previous?.manualUnread ?? false,
      })
    })
    ctx.effect(() => () => {
      this.lifetime.abort()
      for (const stream of this.streams.keys()) stream.end()
      this.streams.clear()
      this.reading.clear()
    }, 'session-controller.control')
  }

  /**
   * Open one generation of Host-wide live control state.
   * @param signal - Remote stream cancellation.
   * @param includeReading - whether the invocation belongs to the Host owner.
   * @returns one complete baseline followed by live replacement frames.
   */
  async *control(signal: AbortSignal, includeReading = false): AsyncIterable<SessionControlFrame> {
    signal.throwIfAborted()
    this.lifetime.signal.throwIfAborted()
    const queue = new ControlQueue()
    this.streams.set(queue, includeReading)
    try {
      yield { type: 'baseline', value: this.baseline(includeReading) }
      yield* queue.iterate(signal)
    } finally {
      this.streams.delete(queue)
      queue.end()
    }
  }

  /**
   * Commit one owner-authorized reading action without opening cold history.
   * @param request - ordinary Session and the observed mark or exact displayed completion.
   * @param signal - cancellation for the metadata lookup.
   */
  async markReading({ sessionId, action }: SessionReadingRequest, signal: AbortSignal): Promise<void> {
    const active = AbortSignal.any([signal, this.lifetime.signal])
    active.throwIfAborted()
    if (action.kind === 'acknowledge') {
      const state = this.reading.get(sessionId)
      if (state?.completedSeq === action.completedSeq && state.readSeq !== action.completedSeq) {
        this.publishReading({ ...state, readSeq: action.completedSeq })
      }
      return
    }

    let live = this.ctx.sessions.get(sessionId)
    if (live === undefined) {
      let stored
      try {
        stored = await this.ctx.get('sessionPersistence')?.stat(sessionId, { signal: active })
      } catch (cause: unknown) {
        active.throwIfAborted()
        throw new RemoteError('session/reading-unavailable', 'Session metadata could not be read', { sessionId }, { cause })
      }
      active.throwIfAborted()
      live = this.ctx.sessions.get(sessionId)
      if (live === undefined && (stored === undefined || stored.header.origin === 'subagent')) {
        throw new RemoteError('session/not-found', 'Ordinary Session not found', { sessionId })
      }
    }
    if (live !== undefined && hasApiSessionSubagentOwner(this.ctx, live, this.ctx.agents.get(sessionId))) {
      throw new RemoteError('session/not-found', 'Ordinary Session not found', { sessionId })
    }

    const current = this.reading.get(sessionId)
    if (action.revision !== (current?.revision ?? null)) {
      throw new RemoteError('session/reading-changed', 'The Session reading state changed', { sessionId })
    }
    const completedSeq = current?.completedSeq ?? null
    const readSeq = action.unread ? current?.readSeq ?? null : completedSeq
    if (action.unread === (current?.manualUnread ?? false) && readSeq === (current?.readSeq ?? null)) return
    this.publishReading({ sessionId, completedSeq, readSeq, manualUnread: action.unread })
  }

  private baseline(includeReading: boolean): SessionControlBaseline {
    const sessions = this.ctx.sessions.list()
    return {
      projections: this.projectionBaseline(sessions),
      ...(includeReading ? { reading: [...this.reading.values()] } : {}),
    }
  }

  private publishReading(update: Omit<SessionReadingState, 'revision'>): void {
    const state: SessionReadingState = { ...update, revision: randomUUID() as SessionReadingRevision }
    this.reading.set(state.sessionId, state)
    for (const [stream, includeReading] of this.streams) {
      if (includeReading) stream.push({
        type: 'projection', key: 'session-controller/reading', sessionId: state.sessionId, value: null, seq: 0, reading: state,
      })
    }
  }

  private projectionBaseline(
    sessions: readonly Session[],
  ): Readonly<Record<SessionId, SessionProjectionBaseline>> {
    const blocks = Object.create(null) as Record<SessionId, SessionProjectionBaseline>
    for (const session of sessions) {
      const snapshot = this.ctx.sessionProjections.snapshot(session)
      blocks[session.id] = {
        asOfSeq: snapshot.asOfSeq,
        // Every projection definition validates its value before snapshot publication.
        values: snapshot.values as SessionProjectionValues,
      }
    }
    return blocks
  }

  private broadcast(frame: SessionControlFrame): void {
    for (const stream of this.streams.keys()) stream.push(frame)
  }
}

class ControlQueue {
  private readonly buffer = new Deque<SessionControlFrame>()
  private wake: (() => void) | undefined
  private done = false

  push(frame: SessionControlFrame): void {
    if (this.done) return
    this.buffer.pushBack(frame)
    const wake = this.wake
    this.wake = undefined
    wake?.()
  }

  end(): void {
    if (this.done) return
    this.done = true
    const wake = this.wake
    this.wake = undefined
    wake?.()
  }

  async *iterate(signal: AbortSignal): AsyncIterable<SessionControlFrame> {
    const onAbort = (): void => { this.end() }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      while (!this.done && !signal.aborted) {
        const frame = this.buffer.popFront()
        if (frame !== undefined) {
          yield frame
          continue
        }
        await new Promise<void>((resolve) => { this.wake = resolve })
      }
      while (this.buffer.size > 0 && !signal.aborted) yield this.buffer.popFront() as SessionControlFrame
    } finally {
      signal.removeEventListener('abort', onAbort)
      this.end()
    }
  }
}
