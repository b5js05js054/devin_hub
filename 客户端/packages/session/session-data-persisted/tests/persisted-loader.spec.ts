/** Real cordis.yml data provider composition retains V4 storage without a live Agent. */
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import * as SessionPlugin from '@deepseek-ai/dsh-session'
import { Session, SessionId, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import * as JsonlPlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'

it('opens cold data read-only without publishing a Session, then resumes through the same Session class', async () => {
  const provider = await import('../src/index.ts')
  expect(provider).toHaveProperty('default')
  const root = await mkdtemp(join(tmpdir(), 'dsh-session-data-'))
  const ctx = new Context()
  const id = SessionId('persisted-data')
  try {
    const path = join(root, 'cordis.yml')
    await writeFile(path, [
      '- id: sessions', "  name: '@deepseek-ai/dsh-session'",
      '- id: persistence', "  name: '@deepseek-ai/dsh-session-persistence-jsonl'",
      '  config:', `    root: ${JSON.stringify(root)}`, '    compression: none',
      '- id: data', "  name: '@deepseek-ai/dsh-session-data-persisted'", '',
    ].join('\n'))
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    ctx.loader.internal = {
      version: 'v2', loadCache: new Map(),
      async import(specifier: string) {
        switch (specifier) {
          case '@deepseek-ai/dsh-session': return SessionPlugin
          case '@deepseek-ai/dsh-session-persistence-jsonl': return JsonlPlugin
          case '@deepseek-ai/dsh-session-data-persisted': return provider
          default: throw new Error(`Unexpected plugin: ${specifier}`)
        }
      },
      register(): never { throw new Error('Unexpected hook') },
      getOrCreateModuleJob(): never { throw new Error('Unexpected job') },
      resolveSync(): never { throw new Error('Unexpected resolution') },
      load(): never { throw new Error('Unexpected load') },
    }
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(path).href } })
    await ctx.loader.await()
    for (const entry of ctx.loader.entries()) await entry.fiber?.await()
    const stored = await ctx.sessionPersistence.create({ version: SESSION_FORMAT_VERSION, id, createdAt: 1, isSeeded: false })
    await stored.append([{ type: 'turn/start', seq: SessionPlugin.SessionSeq(0), time: 1, data: { turn: 1 } }])
    await stored.flush()
    await stored.close()
    let published = 0
    ctx.on('session/created', () => { published++ })
    const read = await ctx.sessionData.open(id, { mode: 'read' })
    expect(published).toBe(0)
    expect(ctx.sessions.list()).toEqual([])
    expect(read.persistedEventCount).toBe(1)
    expect((await read.readEvents()).map(event => event.type)).toEqual(['turn/start', 'turn/end'])
    expect(read).not.toHaveProperty('append')
    const writer = await ctx.sessionPersistence.open(id, 'write')
    expect((await writer.read()).events).toHaveLength(1)
    await writer.close()
    const data = await ctx.sessionData.open(id, { mode: 'write' })
    try {
      const session = Session.fromData(data, { mode: 'restore' })
      await data.flush()
      expect(session).toBeInstanceOf(Session)
      expect(session.header.version).toBe(4)
      expect((await data.readEvents()).map(event => event.type)).toEqual(['turn/start', 'turn/end', 'session/end-seed'])
      expect(published).toBe(0)
    } finally { await data.close() }
    expect(await read.readEvents()).toHaveLength(2)
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
