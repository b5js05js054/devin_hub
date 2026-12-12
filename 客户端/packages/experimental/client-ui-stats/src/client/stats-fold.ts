/** Incremental step metrics; no model requests, full-window scans, or expanded packed streams. */
import type { SessionEventLike } from '@deepseek-ai/dsh-api-session-controller/client'
import { assistantStreamFirstTokenTime } from '@deepseek-ai/dsh-llm/assistant-stream'
import type { StatsStepMetrics, StatsStepState } from './stats-contract.ts'

/** @param turn - recorded turn id. @param step - recorded step id. @returns an empty event accumulator. */
export function emptyStep(turn: number, step: number): StatsStepState {
  return { turn, step, start: null, end: null, first: null, message: null, usage: null, interrupted: false, calls: new Map() }
}

/**
 * Apply one step event; the accumulator's call map belongs only to this Context.
 * @param state - prior accumulator, absent when the loaded window lost step/start.
 * @param event - one validated durable or transient Session event.
 * @returns updated accumulator; unrelated merge-extensible event types leave it unchanged.
 */
export function foldStep(state: StatsStepState | undefined, event: SessionEventLike): StatsStepState | undefined {
  switch (event.type) {
    case 'step/start': return { ...emptyStep(event.data.turn, event.data.step), start: event.time }
    case 'step/end': return { ...(state ?? emptyStep(event.data.turn, event.data.step)), end: event.time }
    case 'assistant/live-chunk': {
      const current = state ?? emptyStep(event.data.turn, event.data.step)
      const chunk = event.data.chunk
      if (chunk.type === 'usage') return { ...current, usage: chunk.usage }
      const token = (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') ? chunk.text !== ''
        : chunk.type === 'tool-call-delta' && (chunk.name !== undefined || chunk.argumentsDelta !== '')
      return token && current.first === null ? { ...current, first: event.time } : current
    }
    case 'assistant/attempt':
    case 'assistant/message': {
      const current = state ?? emptyStep(event.data.turn, event.data.step)
      const first = current.first ?? assistantStreamFirstTokenTime(event.data.stream) ?? null
      if (event.type === 'assistant/attempt') return { ...current, first }
      return { ...current, first, message: event.time, usage: event.data.usage ?? current.usage, interrupted: event.data.interrupted === true }
    }
    case 'tool/call': {
      const current = state ?? emptyStep(event.data.turn, event.data.step)
      const id = event.data.callId
      if (!current.calls.has(id)) current.calls.set(id, { id, name: event.data.name, start: event.time, end: null })
      return current
    }
    case 'tool/result': {
      const current = state ?? emptyStep(event.data.turn, event.data.step)
      const id = event.data.message.source.callId
      const call = current.calls.get(id)
      if (call?.end === null || call === undefined) {
        current.calls.set(id, { id, name: call?.name ?? '', start: call?.start ?? null, end: event.time })
      }
      return current
    }
    // Other plugins extend the Session event union without contributing step measurements.
    default: return state
  }
}

function duration(start: number | null, end: number | null): number | null {
  return start === null || end === null ? null : Math.max(0, end - start)
}

/** @param state - folded step evidence. @returns the display metrics; parallel tool wall spans count once. */
export function stepMetrics(state: StatsStepState): StatsStepMetrics {
  const usage = state.usage
  const context = usage === null ? null : usage.inputTokens + (usage.cacheReadTokens ?? 0) + (usage.cacheWriteTokens ?? 0)
  const output = usage?.outputTokens ?? null
  const decode = duration(state.first, state.message)
  const calls = [...state.calls.values()]
  const spans = calls.filter((call): call is typeof call & { start: number; end: number } => call.start !== null && call.end !== null)
    .sort((left, right) => left.start - right.start)
  let toolWall = 0
  let until = -Infinity
  for (const span of spans) {
    toolWall += Math.max(0, span.end - Math.max(span.start, until))
    until = Math.max(until, span.end)
  }
  const incomplete = spans.length !== calls.length
  return {
    turn: state.turn, step: state.step, start: state.start, end: state.end,
    context, output, cacheRead: usage === null ? null : usage.cacheReadTokens ?? 0,
    cacheWrite: usage === null ? null : usage.cacheWriteTokens ?? 0,
    cacheHit: context === null || context === 0 ? null : (usage?.cacheReadTokens ?? 0) / context,
    ttft: duration(state.start, state.first), model: duration(state.start, state.message), decode,
    tps: output === null || decode === null || decode === 0 ? null : output / (decode / 1000),
    tool: incomplete ? null : spans.reduce((sum, call) => sum + Math.max(0, call.end - call.start), 0),
    toolWall: incomplete ? null : toolWall, wall: duration(state.start, state.end),
    running: state.end === null, interrupted: state.interrupted,
    toolPending: calls.filter(call => call.end === null).length,
  }
}
