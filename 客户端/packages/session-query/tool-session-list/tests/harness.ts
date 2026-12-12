/** Real metadata services with private storage; event-log reads fail if a listing attempts them. */
import { mkdtemp, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SESSION_FORMAT_VERSION, SessionId, type SessionHeader } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Projections from '@deepseek-ai/dsh-session-projection'
import Cache, { projectionCacheDomainSpec, type CheckpointRecord } from '@deepseek-ai/dsh-session-projection-cache'
import Query from '@deepseek-ai/dsh-session-query-sqlite'
import { titleProjectionDefinition } from '@deepseek-ai/dsh-session-title'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import WorkspaceRegistry, { WorkspaceId, workspaceDomainSpec, type WorkspaceRecord } from '@deepseek-ai/dsh-workspace'
import { ApiSessionList } from '@deepseek-ai/dsh-api-session-controller/src/list.ts'
import { onTestFinished, vi } from 'vitest'
import * as plugin from '../src/index.ts'

export function header(id: string, createdAt = 1000, extra: Partial<SessionHeader> = {}): SessionHeader {
  return { version: SESSION_FORMAT_VERSION, id: SessionId(id), createdAt, isSeeded: false, ...extra }
}
export function record(path: string, sessionIds: string[] = [], title = 'Workspace'): WorkspaceRecord {
  return { path, title, sessionIds: sessionIds.map(SessionId), createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z' }
}
export async function directory() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dsh-session-list-')))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  return root
}
export async function setup(options: {
  headers?: SessionHeader[]
  workspaces?: Array<[string, WorkspaceRecord]>
  archived?: string[]
  cached?: Array<[string, CheckpointRecord]>
  cache?: boolean
} = {}) {
  const root = await directory()
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); vi.restoreAllMocks() })
  await ctx.plugin(SessionStore)
  await ctx.plugin(Projections)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root: join(root, 'storage') })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  const workspaces = options.workspaces ?? []
  const domain = await ctx.storageDomain.open(workspaceDomainSpec)
  for (const [id, record] of workspaces) await domain.table('workspaces').put(WorkspaceId(id), record)
  await domain.global.set({ initialized: true, workspaceIds: workspaces.map(([id]) => WorkspaceId(id)),
    archivedSessionIds: (options.archived ?? []).map(SessionId), pinnedSessionIds: [] })
  await domain.close()
  const cached = await ctx.storageDomain.open(projectionCacheDomainSpec)
  for (const [id, value] of options.cached ?? []) await cached.table('sessions').put(SessionId(id), value)
  await cached.close()
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  for (const header of options.headers ?? []) {
    await using handle = await ctx.sessionPersistence.create(header)
    await handle.flush()
  }
  await ctx.plugin(WorkspaceRegistry)
  if (options.cache !== false) await ctx.plugin(Cache, { writeEveryEvents: 1000, writeIntervalMs: 60000 })
  ctx.sessionProjections.register(titleProjectionDefinition)
  new ApiSessionList(ctx, 16)
  await ctx.plugin(Query, { path: ':memory:', openAt: 'never' })
  const fiber = await ctx.plugin(plugin)
  const open = vi.spyOn(ctx.sessionPersistence, 'open').mockRejectedValue(new Error('listing must not open a cold log'))
  const stat = vi.spyOn(ctx.sessionPersistence, 'stat').mockRejectedValue(new Error('listing must not stat each header'))
  const list = vi.spyOn(ctx.sessionPersistence, 'list')
  const read = vi.spyOn(ctx.sessionQuery, 'readSession')
  const activate = vi.spyOn(ctx.agents, 'create')
  let sequence = 0
  return { ctx, fiber, open, stat, list, read, activate,
    call: (name: string, args: unknown = {}, signal = new AbortController().signal) => ctx.tools.execute({
      name, arguments: args, signal, callId: ToolCallId(`list-${++sequence}`),
    }),
  }
}
