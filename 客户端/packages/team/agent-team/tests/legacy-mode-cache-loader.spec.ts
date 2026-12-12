/** Stale Team checkpoint rejection and re-fold through the actual storage-backed observation reader. */
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import SessionProjectionCache, { checkpointRecord, projectionCacheDomainSpec } from '@deepseek-ai/dsh-session-projection-cache'
import { SessionObservationReader } from '@deepseek-ai/dsh-session-query/src/observation.ts'
import { LEGACY_ROOT, legacyModeFixture } from './legacy-mode-fixture.ts'

it('rejects a stored Team v5 checkpoint and re-folds a no-mode board for a cold Session observation', async () => {
  const fixture = await legacyModeFixture('board')
  const storageRoot = join(fixture.directory, 'cache')
  const path = join(storageRoot, projectionCacheDomainSpec.name, 'sessions', `${LEGACY_ROOT}.json`)
  const source = await readFile(new URL('./fixtures/legacy-mode/board-cache-v5.json', import.meta.url), 'utf8')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, source)
  const host = await fixture.open()
  const { ctx } = host
  Object.assign(ctx.loader.builtins, {
    storage: Storage, 'storage-json': StorageJson, 'storage-domain': StorageDomain, cache: SessionProjectionCache,
  })
  await ctx.loader.create({ name: 'cordis:storage' })
  await ctx.loader.create({ name: 'cordis:storage-json', config: { root: storageRoot } })
  await ctx.loader.create({ name: 'cordis:storage-domain', config: { backend: 'json' } })
  await ctx.loader.create({ name: 'cordis:cache', config: { writeEveryEvents: 100, writeIntervalMs: 60_000 } })
  await ctx.loader.await()
  const stored = await ctx.sessionPersistence.stat(LEGACY_ROOT)
  expect(stored).toBeDefined()
  expect(ctx.sessionProjectionCache.cachedSnapshot(stored!.header, ['agentTeam'])).toBeUndefined()

  using observation = await new SessionObservationReader(ctx).read(LEGACY_ROOT)
  expect(observation.source).toBe('prepared')
  expect(observation.projections?.values.agentTeam).toMatchObject({
    enabled: true, tasks: [{ id: 'task-1', revision: 2, subject: 'Review legacy board' }],
  })
  expect(ctx.sessions.get(LEGACY_ROOT)).toBeUndefined()
  expect(ctx.agents.get(LEGACY_ROOT)).toBeUndefined()

  const { agent: lead } = await host.resume()
  expect(ctx.agentTeams.isEnabled(lead)).toBe(true)
  await expect(ctx.agentTeams.createTask(lead, { subject: 'After cold read', description: 'Continue the Team' }))
    .resolves.toMatchObject({ id: 'task-2' })
  await ctx.sessionProjectionCache.write(lead.session)
  const document = JSON.parse(await readFile(path, 'utf8')) as { record: unknown }
  const rewritten = checkpointRecord.parse(document.record)
  expect(rewritten.rows['agentTeam']?.ver).toBeGreaterThan(5)
  expect(rewritten.rows['agentTeam']?.val).toMatchObject({ enabled: true, tasks: [{ id: 'task-1' }, { id: 'task-2' }] })
})
