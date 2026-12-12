/** Session-owned incremental Statistics target; only changed turns are re-aggregated. */
import type { ConversationTimelineSnapshot, ConversationViewBuilder, ConversationViewDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { StatsMetrics, StatsSnapshot, StatsStepMetrics, StatsTurnMetrics, StatsViewNode } from './stats-contract.ts'

/** Stable empty value while a Session has not published statistics. */
export const EMPTY_STATS: StatsSnapshot = { turns: [], stepCount: 0 }

function sum(steps: readonly StatsStepMetrics[], key: keyof StatsMetrics): number | null {
  const values = steps.map(step => step[key])
  return values.some(value => value === null) ? null : values.reduce<number>((total, value) => total + (value ?? 0), 0)
}

function aggregate(turn: number, input: Iterable<StatsStepMetrics>): StatsTurnMetrics {
  const steps = [...input].sort((left, right) => left.step - right.step)
  const contextSum = sum(steps, 'context')
  const cacheRead = sum(steps, 'cacheRead')
  const decode = sum(steps, 'decode')
  const output = sum(steps, 'output')
  const first = steps[0]
  const last = steps.at(-1)
  return {
    turn, steps, context: last?.context ?? null, output, cacheRead, cacheWrite: sum(steps, 'cacheWrite'),
    cacheHit: contextSum === null || contextSum === 0 || cacheRead === null ? null : cacheRead / contextSum,
    ttft: sum(steps, 'ttft'), model: sum(steps, 'model'), decode,
    tps: output === null || decode === null || decode === 0 ? null : output / (decode / 1000),
    tool: sum(steps, 'tool'), toolWall: sum(steps, 'toolWall'),
    wall: first?.start === null || first === undefined || last?.end === null || last === undefined ? null : Math.max(0, last.end - first.start),
    running: steps.some(step => step.running),
  }
}

class StatsBuilder implements ConversationViewBuilder<StatsViewNode, StatsSnapshot> {
  readonly empty = EMPTY_STATS
  private turns = new Map<number, Map<string, StatsStepMetrics>>()
  private published = new Map<number, StatsTurnMetrics>()

  replace({ nodes, timeline }: { nodes: readonly StatsViewNode[]; timeline: ConversationTimelineSnapshot }): StatsSnapshot {
    this.turns.clear()
    this.published.clear()
    return this.apply({ upserts: nodes, timeline })
  }

  apply({ upserts, timeline }: { upserts: readonly StatsViewNode[]; timeline: ConversationTimelineSnapshot }): StatsSnapshot {
    const changed = new Set<number>()
    for (const node of upserts) {
      const step = node.data
      let turn = this.turns.get(step.turn)
      if (turn === undefined) { turn = new Map(); this.turns.set(step.turn, turn) }
      turn.set(node.key, step)
      changed.add(step.turn)
    }
    for (const id of changed) {
      const turn = this.turns.get(id)
      if (turn !== undefined) this.published.set(id, aggregate(id, turn.values()))
    }
    const turns = [...this.published.values()].sort((left, right) => left.turn - right.turn).map(turn => {
      const end = timeline.turns.get(turn.turn)?.end
      return end === undefined || !turn.running ? turn : { ...turn, running: false, steps: turn.steps.map(step => ({ ...step, running: false })) }
    })
    return { turns, stepCount: turns.reduce((total, turn) => total + turn.steps.length, 0) }
  }
}

/** A distinct builder is created for each Session binding. */
export const statsViewDefinition: ConversationViewDefinition<StatsViewNode, StatsSnapshot> = { target: 'stats', create: () => new StatsBuilder() }
