/** Durable, child-owned worktree records and their restart-safe projection. */
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { pluginRecordOf, SessionId } from '@deepseek-ai/dsh-session'
import type { ProjectionDefinition } from '@deepseek-ai/dsh-session-projection'
import { foldSubagentDescriptor } from '@deepseek-ai/dsh-subagent'
import { evidenceSchema, foldEvidence } from './review-evidence.ts'

/** Whole lifecycle state of one checkout allocated for a local child. */
export interface IsolationRecord {
  readonly version: 1
  readonly owner: SessionId
  readonly path: string
  readonly branch: string
  readonly baseCommit: string
  readonly repositoryRoot: string
  readonly gitDirectory: string
  readonly status: 'active' | 'retained' | 'removed'
  readonly reason: string
}

interface IsolationState {
  readonly owner: SessionId
  readonly ownFrom: number
  readonly provider: string | null
  readonly record: IsolationRecord | null
  readonly invalid: boolean
  readonly evidence: z.infer<typeof evidenceSchema>
}

const absolutePath = z.string().refine(isAbsolute)
const recordSchema: z.ZodType<IsolationRecord> = z.object({
  version: z.literal(1), owner: z.string().min(1).transform(SessionId),
  path: absolutePath, branch: z.string().min(1), baseCommit: z.string().regex(/^[0-9a-f]{40,64}$/),
  repositoryRoot: absolutePath, gitDirectory: absolutePath,
  status: z.enum(['active', 'retained', 'removed']), reason: z.string(),
}).strict()

const stateSchema = z.object({
  owner: z.string().transform(SessionId), ownFrom: z.number().int().nonnegative(),
  provider: z.string().nullable(), record: recordSchema.nullable(), invalid: z.boolean(), evidence: evidenceSchema,
})

declare module '@deepseek-ai/dsh-session/types' {
  interface PluginRecordMap {
    /** Child-owned worktree identity and whole cleanup outcome; no automatic merge. */
    'plugin:worktree/isolation': IsolationRecord
  }
}

declare module '@deepseek-ai/dsh-session-projection/types' {
  interface SessionProjectionStateMap {
    /** Own-suffix subagent identity and worktree lifecycle, excluding fork ancestors. */
    worktreeIsolation: IsolationState
  }
}

/** Reconstruct isolation from validated records, never from an inherited ancestor checkout. */
export const isolationProjection = {
  key: 'worktreeIsolation', stateVersion: 2, stateSchema,
  init: (header, inheritedEventCount) => ({ owner: header.id, ownFrom: inheritedEventCount, provider: null, record: null, invalid: false,
    evidence: { writes: [], pendingWrites: [], tests: [], omittedTests: 0 } }),
  apply: (state, event) => {
    if (event.seq < state.ownFrom) return state
    if (event.type === 'subagent/descriptor') {
      try {
        return { ...state, provider: foldSubagentDescriptor([event])?.provider ?? null }
      } catch (error) {
        // A damaged durable descriptor cannot authorize checkout allocation.
        void error
        return { ...state, invalid: true }
      }
    }
    const record = pluginRecordOf(event)
    if (record?.type !== 'plugin:worktree/isolation') {
      if (state.invalid || state.record?.status !== 'active') return state
      const evidence = foldEvidence(state.evidence, event, state.record.path, state.owner)
      return evidence === state.evidence ? state : { ...state, evidence }
    }
    const parsed = recordSchema.safeParse(record.data)
    return parsed.success && parsed.data.owner === state.owner
      ? { ...state, record: parsed.data }
      : { ...state, invalid: true }
  },
} satisfies ProjectionDefinition<'worktreeIsolation'>
