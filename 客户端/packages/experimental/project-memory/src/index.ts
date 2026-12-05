/** Local project memory review operations for the Settings page. */
import { randomUUID } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { KvTable } from '@deepseek-ai/dsh-storage-domain'
import type {} from '@deepseek-ai/dsh-workspace'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { checkedField } from './fields.ts'
import { memoryDomain, type StoredMemory } from './records.ts'
import type { MemoryEntry, MemoryHit, MemoryId } from './types.ts'

export type * from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Review service mounted by the optional project memory package. */
    projectMemory: ProjectMemory
  }
}

/** Stores manually reviewed notes using the Host's durable domain facility. */
export default class ProjectMemory extends TypertRemoteService {
  static inject = ['storageDomain', 'workspaceRegistry']
  private notes!: KvTable<MemoryId, StoredMemory>
  private readonly reviews = { tail: Promise.resolve() }

  private change<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.reviews.tail.then(operation)
    this.reviews.tail = result.then(() => {}, () => {})
    return result
  }

  constructor(ctx: Context) { super(ctx, 'projectMemory') }

  protected async [Service.init](): Promise<void> {
    const domain = await this.ctx.storageDomain.open(memoryDomain)
    this.ctx.effect(() => () => domain.close(), 'project-memory: storage')
    this.notes = domain.table('notes')
  }

  private authorize(workspaceId: WorkspaceId): void {
    if (this.ctx.invocation?.peer.principal.kind !== 'owner') {
      throw new RemoteError('project-memory/owner', 'Only the local Host owner can review project memory.', {})
    }
    if (!this.ctx.workspaceRegistry.get(workspaceId)) {
      throw new RemoteError('project-memory/workspace', 'Select a registered project.', {})
    }
  }

  /**
   * Read the selected project's review list, including pending versions.
   * @param workspaceId - registered project identity.
   * @returns notes with their complete review histories.
   */
  @Remote
  list(workspaceId: WorkspaceId): MemoryEntry[] {
    this.authorize(workspaceId)
    return [...this.notes.entries()].filter(([, row]) => row.workspaceId === workspaceId).map(([, row]) => row.entry)
  }

  /**
   * Retrieve the latest approved version of each matching memory.
   * @param workspaceId - selected project.
   * @param query - search terms in the approved text or citation.
   * @returns current approved matches, with source and version.
   */
  @Remote
  search(workspaceId: WorkspaceId, query: string): MemoryHit[] {
    const entries = this.list(workspaceId)
    const terms = query.normalize('NFKC').toLowerCase().match(/[\p{L}\p{N}]+/gu)
    if (!terms) return []
    return entries.flatMap(({ id, versions }) => {
      const version = versions.findLast(candidate => candidate.approved)
      if (!version) return []
      const text = (version.text + ' ' + version.source).normalize('NFKC').toLowerCase()
      if (!terms.every(term => text.includes(term))) return []
      return [{ id, version: version.version, text: version.text, source: version.source }]
    })
  }

  private current(workspaceId: WorkspaceId, id: MemoryId, revision: number): StoredMemory {
    this.authorize(workspaceId)
    const row = this.notes.get(id)
    if (row?.workspaceId !== workspaceId) throw new RemoteError('project-memory/missing', 'Memory is unavailable.', {})
    if (row.entry.revision !== revision) throw new RemoteError('project-memory/stale', 'Refresh the review list.', {})
    return row
  }

  /**
   * Approve the displayed pending version.
   * @param workspaceId - selected project.
   * @param id - memory being reviewed.
   * @param revision - revision displayed to the reviewer.
   * @returns the approved review history.
   */
  @Remote
  async approve(workspaceId: WorkspaceId, id: MemoryId, revision: number): Promise<MemoryEntry> {
    return this.change(async () => {
      const { entry } = this.current(workspaceId, id, revision)
      const latest = entry.versions.at(-1)!
      if (latest.approved) throw new RemoteError('project-memory/stale', 'This version is already approved.', {})
      const versions = [...entry.versions.slice(0, -1), { ...latest, approved: true }]
      const next = { id, revision: revision + 1, versions }
      await this.notes.put(id, { workspaceId, entry: next })
      return next
    })
  }

  /**
   * Submit a corrected version while the prior approval remains searchable.
   * @param workspaceId - selected project.
   * @param id - memory being corrected.
   * @param revision - revision displayed to the reviewer.
   * @param text - replacement text.
   * @param source - citation for the replacement.
   * @returns the updated review history.
   */
  @Remote
  async correct(workspaceId: WorkspaceId, id: MemoryId, revision: number, text: string, source: string): Promise<MemoryEntry> {
    return this.change(async () => {
      const { entry } = this.current(workspaceId, id, revision)
      const correction = { version: entry.versions.length + 1, approved: false, text: checkedField('text', text), source: checkedField('source', source) }
      const next = { id, revision: revision + 1, versions: [...entry.versions, correction] }
      await this.notes.put(id, { workspaceId, entry: next })
      return next
    })
  }

  /**
   * Erase all versions of the selected memory.
   * @param workspaceId - selected project.
   * @param id - memory to erase.
   * @param revision - revision displayed to the reviewer.
   */
  @Remote
  async erase(workspaceId: WorkspaceId, id: MemoryId, revision: number): Promise<void> {
    await this.change(async () => {
      this.current(workspaceId, id, revision)
      await this.notes.delete(id)
    })
  }

  /**
   * Submit a user-authored version for review.
   * @param workspaceId - selected project.
   * @param text - note supplied by the user.
   * @param source - user-supplied citation.
   * @returns the newly persisted proposal.
   */
  @Remote
  async propose(workspaceId: WorkspaceId, text: string, source: string): Promise<MemoryEntry> {
    this.authorize(workspaceId)
    const entry: MemoryEntry = { id: randomUUID() as MemoryId, revision: 1, versions: [{ version: 1, approved: false, text: checkedField('text', text), source: checkedField('source', source) }] }
    await this.notes.put(entry.id, { workspaceId, entry })
    return entry
  }
}
