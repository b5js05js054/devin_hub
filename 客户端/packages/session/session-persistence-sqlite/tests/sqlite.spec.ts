/** Optional SQLite persistence exposes event rows while preserving source JSONL histories. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as SessionPlugin from '@deepseek-ai/dsh-session'
import { Session, SessionId, SessionSeq, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { SessionAlreadyOwnedError, SessionReadOnlyError } from '@deepseek-ai/dsh-session-persistence'
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, readFile, rm, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

it('loads the optional provider, stores event rows, isolates readers and preserves first-open JSONL bytes', async () => {
  const plugin = await import('../src/index.ts')
  expect(plugin).toHaveProperty('apply')
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-sqlite-'))
  const ctx = new Context()
  const id = SessionId('sql-import')
  const sourceDir = join(root, '_no-cwd', id)
  const source = join(sourceDir, 'session.v4.jsonl')
  const bytes = [
    JSON.stringify({ type: 'session', version: 4, id, createdAt: 1, isSeeded: false, delegationDepth: 0 }),
    JSON.stringify({ type: 'turn/start', seq: 0, time: 1, data: { turn: 1 } }),
    JSON.stringify({ type: 'turn/end', seq: 1, time: 2, data: { turn: 1, reason: { kind: 'completed' } } }), '',
  ].join('\n')
  try {
    await mkdir(sourceDir, { recursive: true })
    await writeFile(source, bytes)
    const config = join(root, 'cordis.yml')
    await writeFile(config, [
      '- id: sessions', "  name: '@deepseek-ai/dsh-session'",
      '- id: persistence', "  name: '@deepseek-ai/dsh-session-persistence-sqlite'",
      '  config:', `    root: ${JSON.stringify(root)}`, '    compression: none', '',
    ].join('\n'))
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    ctx.loader.internal = {
      version: 'v2', loadCache: new Map(),
      async import(specifier: string) {
        if (specifier === '@deepseek-ai/dsh-session') return SessionPlugin
        if (specifier === '@deepseek-ai/dsh-session-persistence-sqlite') return plugin
        throw new Error(`Unexpected plugin: ${specifier}`)
      },
      register(): never { throw new Error('Unexpected hook') },
      getOrCreateModuleJob(): never { throw new Error('Unexpected job') },
      resolveSync(): never { throw new Error('Unexpected resolution') },
      load(): never { throw new Error('Unexpected load') },
    }
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    for (const entry of ctx.loader.entries()) await entry.fiber?.await()
    const reader = await ctx.sessionPersistence.open(id, 'read')
    const writer = await ctx.sessionPersistence.open(id, 'write')
    try {
      expect((await reader.read(1, 1)).events).toMatchObject([{ seq: 1, type: 'turn/end' }])
      await expect(reader.append([])).rejects.toBeInstanceOf(SessionReadOnlyError)
      await expect(ctx.sessionPersistence.open(id, 'write')).rejects.toBeInstanceOf(SessionAlreadyOwnedError)
      const batch = [{ type: 'turn/start' as const, seq: SessionSeq(2), time: 3, data: { turn: 2 } }]
      await writer.append(batch)
      await writer.flush()
      expect((await reader.read()).events).toHaveLength(3)
      await expect(writer.append(batch)).rejects.toThrow(/seq/)
      expect((await reader.read()).events).toHaveLength(3)
      expect(await readFile(source, 'utf8')).toBe(bytes)
      const db = new DatabaseSync(join(root, '.sqlite', 'sessions.v4.sqlite'), { readOnly: true })
      try {
        expect(db.prepare('SELECT seq, type FROM events WHERE session_id = ? ORDER BY seq').all(id)).toEqual([
          { seq: 0, type: 'turn/start' }, { seq: 1, type: 'turn/end' }, { seq: 2, type: 'turn/start' },
        ])
        expect(db.prepare('PRAGMA user_version').get()).toMatchObject({ user_version: 1 })
      } finally { db.close() }
    } finally { await reader.close(); await writer.close() }
    const fresh = Session.create(SessionId('sql-live'))
    const handle = await ctx.sessionPersistence.create({ ...fresh.header, version: SESSION_FORMAT_VERSION })
    const detach = ctx.sessions.enter(fresh)
    ctx.sessions.announce(fresh)
    try {
      fresh.append('turn/start', { turn: 1 })
      await ctx.sessions.flush(fresh)
      expect((await handle.read()).events).toMatchObject([{ type: 'turn/start', seq: 0 }])
    } finally { detach(); await handle.close() }
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
