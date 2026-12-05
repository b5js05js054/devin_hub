/** Workspace-owned review and retrieval values. */
import type { Branded } from '@deepseek-ai/dsh-brand'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface RemoteErrorDetailsMap {
    'project-memory/owner': Record<never, never>
    'project-memory/workspace': Record<never, never>
    'project-memory/missing': Record<never, never>
    'project-memory/stale': Record<never, never>
    'project-memory/sensitive': { field: 'text' | 'source' }
    'project-memory/input': { field: 'text' | 'source' }
  }
}

/** Stable identity of one note across all its revisions. */
export type MemoryId = Branded<'ProjectMemoryId'>

/** A user-supplied note and citation as seen at explicit review. */
export interface MemoryVersion {
  version: number
  approved: boolean
  text: string
  source: string
}

/** One approved revision returned by a project search. */
export interface MemoryHit {
  id: MemoryId
  version: number
  text: string
  source: string
}

/** Complete review history and the revision required by the next change. */
export interface MemoryEntry {
  id: MemoryId
  revision: number
  versions: MemoryVersion[]
}
