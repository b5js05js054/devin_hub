/** Optional SQLite Session persistence; JSONL remains the shipped default provider. @module */
import { Context, type Fiber } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import * as JsonlPlugin from '@deepseek-ai/dsh-session-persistence-jsonl'
import { resolve } from 'node:path'
import { openDatabase } from './schema.ts'
import { SqliteSessionPersistence } from './persistence.ts'

/** Loader label for this optional provider. */
export const name = 'session-persistence-sqlite'
/** Configures the event database and the read-only legacy JSONL adapter. */
export interface Config {
  /** Root containing JSONL history and the independent .sqlite database directory. */
  root: string
  /** Existing JSONL encoding; omitted selects the JSONL provider's zstd default. */
  compression?: 'none' | 'zstd'
  /** Maximum legacy listing operations; omitted selects 3. */
  listConcurrency?: number
  /** Maximum SQLite contention wait; omitted selects 5000 ms. */
  busyTimeoutMs?: number
}
/** Validate storage coordinates and bounded lock waits before activation. */
export const Config: z<Config> = z.object({
  root: z.string().required(), compression: z.union(['none', 'zstd'] as const).default('zstd'),
  listConcurrency: z.natural().min(1).default(3), busyTimeoutMs: z.natural().max(60000).default(5000),
})

/**
 * Register SQLite while retaining database and routing through consumer teardown.
 * @param ctx - plugin owner.
 * @param config - validated storage and legacy-reader configuration.
 * @returns after the provider and its isolated JSONL reader are ready.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const root = resolve(config.root)
  const db = await openDatabase(root, config.busyTimeoutMs ?? 5000)
  let service!: Fiber
  let persistence: SqliteSessionPersistence | undefined
  try {
    ctx.effect(function* () {
      const resources = ctx.plugin({ name: 'sqlite-session-resources', apply() {} })
      yield resources.dispose
      const legacy = resources.ctx.isolate('sessionPersistence').plugin(JsonlPlugin, {
        root, compression: config.compression ?? 'zstd', listConcurrency: config.listConcurrency ?? 3,
      })
      yield legacy.dispose
      yield async () => { if (persistence === undefined) db.close(); else await persistence.close() }
      service = ctx.plugin({
        name: 'sqlite-session-service',
        async apply(serviceCtx: Context) {
          await legacy.await()
          const legacyPersistence = legacy.ctx.get('sessionPersistence')
          if (legacyPersistence === undefined) throw new Error('SQLite Session legacy JSONL reader did not register its persistence service')
          persistence = new SqliteSessionPersistence(serviceCtx, resources.ctx, root, db, legacyPersistence)
        },
      })
      yield service.dispose
    }, 'SQLite Session storage and routing')
    await service.await()
  } catch (error: unknown) {
    if (persistence === undefined) {
      try { db.close() } catch (_alreadyClosed: unknown) {
        // Failed plugin initialization may already have released the connection.
      }
    }
    throw error
  }
}
