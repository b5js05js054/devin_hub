/** SQLite refusal, atomic failure and provider teardown operate on real temporary databases. */
import { Context } from '@deepseek-ai/cordis'
import * as SqlitePlugin from '../src/index.ts'
import SessionPlugin from '@deepseek-ai/dsh-session'
import { SessionId, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { SessionFormatUnsupportedError, SessionHandleClosedError } from '@deepseek-ai/dsh-session-persistence'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('rolls back a rejected multi-event SQL batch, closes readers on unload and releases the writer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-failure-'))
  const ctx = new Context()
  const reopened = new Context()
  try {
    const fiber = ctx.plugin(SqlitePlugin, { root, compression: 'none' })
    await fiber
    const id = SessionId('atomic-batch')
    const handle = await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false })
    const reader = await ctx.sessionPersistence.open(id, 'read')
    const db = new DatabaseSync(join(root, '.sqlite', 'sessions.v4.sqlite'))
    try {
      db.exec("CREATE TRIGGER reject_second BEFORE INSERT ON events WHEN NEW.seq = 1 BEGIN SELECT RAISE(ABORT, 'injected row failure'); END")
      const events = [
        { type: 'turn/start' as const, seq: SessionSeq(0), time: 1, data: { turn: 1 } },
        { type: 'turn/end' as const, seq: SessionSeq(1), time: 2, data: { turn: 1, reason: { kind: 'completed' as const } } },
      ]
      await expect(handle.append(events)).rejects.toThrow('injected row failure')
      expect((await reader.read()).events).toEqual([])
      expect((await ctx.sessionPersistence.stat(id))?.eventCount).toBe(0)
      db.exec('DROP TRIGGER reject_second')
      await handle.append(events)
      await handle.flush()
      expect((await reader.read()).events).toHaveLength(2)
    } finally { db.close() }
    await fiber.dispose()
    expect(ctx.get('sessionPersistence')).toBeUndefined()
    await expect(reader.read()).rejects.toBeInstanceOf(SessionHandleClosedError)
    await reopened.plugin(SqlitePlugin, { root, compression: 'none' })
    const writer = await reopened.sessionPersistence.open(id, 'write')
    try { expect((await writer.read()).events).toHaveLength(2) } finally { await writer.close() }
  } finally {
    await ctx.fiber.dispose()
    await reopened.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})

it('refuses future SQLite generations and foreign schema without overwriting either file', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-future-'))
  const ctx = new Context()
  try {
    const directory = join(root, '.sqlite')
    await mkdir(directory)
    const future = join(directory, 'sessions.v5.sqlite')
    await writeFile(future, 'future-session-bytes')
    await expect(ctx.plugin(SqlitePlugin, { root, compression: 'none' })).rejects.toBeInstanceOf(SessionFormatUnsupportedError)
    expect(await readFile(future, 'utf8')).toBe('future-session-bytes')
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
  const foreignRoot = await mkdtemp(join(tmpdir(), 'dsh-sqlite-foreign-'))
  const foreignCtx = new Context()
  try {
    await mkdir(join(foreignRoot, '.sqlite'))
    const path = join(foreignRoot, '.sqlite', 'sessions.v4.sqlite')
    const db = new DatabaseSync(path)
    db.exec("PRAGMA application_id = 1146310723; PRAGMA user_version = 3; CREATE TABLE upstream_only (value TEXT); INSERT INTO upstream_only VALUES ('keep')")
    db.close()
    const before = await readFile(path)
    await expect(foreignCtx.plugin(SqlitePlugin, { root: foreignRoot, compression: 'none' })).rejects.toBeInstanceOf(SessionFormatUnsupportedError)
    expect(await readFile(path)).toEqual(before)
  } finally { await foreignCtx.fiber.dispose(); await rm(foreignRoot, { recursive: true, force: true }) }
})

it('keeps routing through an injected consumer final checkpoint before provider unload', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-unload-'))
  const ctx = new Context()
  const after = new Context()
  try {
    await ctx.plugin(SessionPlugin)
    const provider = ctx.plugin(SqlitePlugin, { root, compression: 'none' })
    await provider
    const session = ctx.sessions.create(SessionId('consumer-final'))
    const writer = await ctx.sessionPersistence.create(session.header)
    session.append('turn/start', { turn: 1 })
    await ctx.sessions.flush(session)
    const consumer = ctx.plugin({
      name: 'sqlite-final-consumer', inject: ['sessionPersistence'],
      apply(consumerCtx: Context) {
        consumerCtx.effect(() => async () => {
          await Promise.resolve()
          session.append('turn/end', { turn: 1, reason: { kind: 'completed' } })
          await consumerCtx.sessionPersistence.flush()
        })
      },
    })
    await consumer
    await provider.dispose()
    await writer.close()
    await after.plugin(SqlitePlugin, { root, compression: 'none' })
    const read = await after.sessionPersistence.open(session.id, 'read')
    try { expect((await read.read()).events.map(event => event.type)).toEqual(['turn/start', 'turn/end']) } finally { await read.close() }
  } finally { await ctx.fiber.dispose(); await after.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})
