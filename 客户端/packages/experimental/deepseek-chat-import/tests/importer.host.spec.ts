/** A ZIP becomes cold persisted Sessions, never a model request. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { strToU8, zipSync } from 'fflate'
import { afterEach, expect, it } from 'vitest'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import { Session } from '@deepseek-ai/dsh-session'
import { importDeepseekChatExport } from '../src/importer.ts'
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })

it('stores exported timestamps and complete history in a chosen Workspace and keeps it after import disposal', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-import-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const ctx = new Context(); cleanups.push(() => ctx.fiber.dispose())
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  const attached: string[] = []; let id = 0
  const file = { id: 'chat', title: 'My export', inserted_at: '2026-01-01T00:00:00Z', messages: [
    { id: 1, parent_id: null, role: 'USER', status: 'FINISHED', inserted_at: '2026-01-01T00:00:00Z', fragments: [{ type: 'REQUEST', content: 'Question' }] },
    { id: 2, parent_id: 1, role: 'ASSISTANT', status: 'FINISHED', inserted_at: '2026-01-01T00:00:02Z', fragments: [{ type: 'THINK', content: 'Think' }, { type: 'RESPONSE', content: 'Answer' }] },
  ] }
  const archive = zipSync({ 'manifest.json': strToU8('{"export_format_version":3}'),
    'chat_session_index.json': strToU8(JSON.stringify([{ id: 'chat', inserted_at: file.inserted_at, updated_at: file.inserted_at }])),
    'chat_sessions/chat.json': strToU8(JSON.stringify(file)) })
  const result = await importDeepseekChatExport({ sessionPersistence: ctx.sessionPersistence, workspaceRegistered: () => true,
    createId: () => `id-${++id}`, warn: () => {} }, { archive, workspace: { id: 'work', path: root,
    attachSession: async (id) => { attached.push(id) } },
  limits: { maxSessions: 10, maxEntryBytes: 10_000, maxTitleBytes: 80 }, onProgress: () => {} }, new AbortController().signal)
  expect(result.sessionIds).toEqual(attached)
  const reader = await ctx.sessionPersistence.open(result.sessionIds[0]!, 'read')
  const { events } = await reader.read(); await reader.close()
  expect(reader.header.createdAt).toBe(Date.parse(file.inserted_at))
  expect(reader.header.cwd).toBe(root)
  const restored = Session.create(reader.id, events, reader.header)
  expect(restored.deriveMessages().map(message => message.role)).toEqual(['user', 'assistant'])
  expect(JSON.stringify(events)).toContain('My export')
  expect(JSON.stringify(events)).toContain('Think')
})
