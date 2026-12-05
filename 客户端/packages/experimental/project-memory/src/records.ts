/** Durable workspace-scoped notes with their complete review history. */
import { z } from 'zod'
import type { DomainSpec, DomainTableSpec } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { checkedField } from './fields.ts'
import type { MemoryEntry, MemoryId } from './types.ts'

/** One local note owned by a registered workspace. */
export interface StoredMemory {
  workspaceId: WorkspaceId
  entry: MemoryEntry
}

const version = z.object({
  version: z.int().positive(),
  approved: z.boolean(),
  text: z.string().transform(value => checkedField('text', value)),
  source: z.string().transform(value => checkedField('source', value)),
})

const notes: DomainTableSpec<MemoryId, StoredMemory> = {
  valueSchema: z.object({
    workspaceId: z.string().transform(value => value as WorkspaceId),
    entry: z.object({
      id: z.uuid().transform(value => value as MemoryId),
      revision: z.int().positive(),
      versions: z.array(version).nonempty(),
    }),
  }),
}

/** Storage declaration consumed by the Host's injected local domain facility. */
export const memoryDomain = { name: 'project_memory', version: 1, tables: { notes } } satisfies DomainSpec
