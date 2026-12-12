/** Invalid stored data and cancelled opens never keep a writer or publish a live Session. */
import { Context } from '@deepseek-ai/cordis'
import SessionPlugin from '@deepseek-ai/dsh-session'
import { SessionId, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import * as JsonlPlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import PersistedData from '../src/index.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'

it('releases a cancelled open and closes writable data without changing the stored prefix', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-data-invalid-'))
  const ctx = new Context()
  try {
    await ctx.plugin(SessionPlugin)
    await ctx.plugin(JsonlPlugin, { root, compression: 'none' })
    await ctx.plugin(PersistedData)
    const id = SessionId('invalid-surface')
    const handle = await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false })
    await handle.append([{ type: 'turn/start', seq: SessionSeq(0), time: 1, data: { turn: 1 } }])
    await handle.close()
    const cancelled = new AbortController()
    cancelled.abort(new Error('cancelled data open'))
    await expect(ctx.sessionData.open(id, { mode: 'write', signal: cancelled.signal })).rejects.toThrow('cancelled data open')
    const recovered = await ctx.sessionPersistence.open(id, 'write')
    try { expect((await recovered.read()).events).toHaveLength(1) } finally { await recovered.close() }
    expect(ctx.sessions.list()).toEqual([])
    const data = await ctx.sessionData.open(id, { mode: 'write' })
    await data.close()
    await data.close()
    await expect(data.flush()).rejects.toThrow(/closed/)
    const available = await ctx.sessionPersistence.open(id, 'write')
    try { expect((await available.read()).events).toHaveLength(1) } finally { await available.close() }
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})
