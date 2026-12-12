/** An unconfirmed rollback stops every dependent read and write until the provider is replaced. */
import { Context } from '@deepseek-ai/cordis'
import * as JsonlPlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import { SessionId, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { SqliteSessionPersistence } from '../src/persistence.ts'
import { openDatabase } from '../src/schema.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'

it('refuses subsequent operations after SQLite cannot confirm rollback', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-unknown-'))
  const ctx = new Context()
  const legacy = new Context()
  const db = await openDatabase(root, 5000)
  let persistence: SqliteSessionPersistence | undefined
  try {
    await legacy.plugin(JsonlPlugin, { root, compression: 'none' })
    persistence = new SqliteSessionPersistence(ctx, ctx, root, db, legacy.sessionPersistence)
    const id = SessionId('rollback-unknown')
    const handle = await persistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false })
    await handle.flush()
    const reader = await persistence.open(id, 'read')
    db.exec("CREATE TRIGGER reject_second BEFORE INSERT ON events WHEN NEW.seq = 1 BEGIN SELECT RAISE(ABORT, 'injected row failure'); END")
    const exec = db.exec.bind(db)
    const fault = vi.spyOn(db, 'exec').mockImplementation(sql => {
      if (sql === 'ROLLBACK') throw new Error('injected rollback failure')
      exec(sql)
    })
    try {
      const events = [
        { type: 'turn/start' as const, seq: SessionSeq(0), time: 1, data: { turn: 1 } },
        { type: 'turn/end' as const, seq: SessionSeq(1), time: 2, data: { turn: 1, reason: { kind: 'completed' as const } } },
      ]
      const failure = await handle.append(events).then(() => undefined, (error: unknown) => error)
      expect(failure).toBeInstanceOf(AggregateError)
      expect(String(failure)).toContain('outcome is unknown')
      await expect(handle.append(events)).rejects.toBe(failure)
      await expect(reader.read()).rejects.toBe(failure)
      await expect(persistence.stat(id)).rejects.toBe(failure)
      await expect(persistence.list()).rejects.toBe(failure)
      await expect(persistence.open(id, 'read')).rejects.toBe(failure)
      await expect(persistence.create({ version: SESSION_FORMAT_VERSION, id: SessionId('blocked-create'), createdAt: 2, isSeeded: false })).rejects.toBe(failure)
    } finally { fault.mockRestore() }
  } finally {
    try { if (persistence === undefined) db.close(); else await persistence.close() } finally {
      await ctx.fiber.dispose()
      await legacy.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    }
  }
})
