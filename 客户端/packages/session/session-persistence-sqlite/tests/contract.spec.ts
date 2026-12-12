/** The optional provider obeys the existing persistence seam, including failure and close paths. */
import { Context } from '@deepseek-ai/cordis'
import * as SqlitePlugin from '../src/index.ts'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runPersistenceContract } from '../../session-persistence/tests/contract.ts'

runPersistenceContract('sqlite-event-rows', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sqlite-contract-'))
  const mount = async () => {
    const ctx = new Context()
    try { await ctx.plugin(SqlitePlugin, { root, compression: 'none' }) } catch (error: unknown) { await ctx.fiber.dispose(); throw error }
    return { persistence: ctx.sessionPersistence, dispose: () => ctx.fiber.dispose() }
  }
  const instance = await mount()
  return {
    ...instance, reopen: mount,
    dispose: async () => { try { await instance.dispose() } finally { await rm(root, { recursive: true, force: true }) } },
  }
})
