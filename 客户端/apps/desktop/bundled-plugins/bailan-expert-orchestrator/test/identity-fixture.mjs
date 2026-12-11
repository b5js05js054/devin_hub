/** Real Loader-backed identity dependencies for the expert tool regression suites. */
import assert from 'node:assert/strict'
import { rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '../../../../../vendor/cordis/src/index.ts'
import Loader from '../../../../../vendor/loader/src/index.ts'
import Include from '../../../../../vendor/include/src/index.ts'
import Storage from '../../../../../packages/storage/storage/src/index.ts'
import * as StorageJson from '../../../../../packages/storage/storage-json/src/index.ts'
import * as StorageDomain from '../../../../../packages/storage/storage-domain/src/index.ts'
import Sessions from '../../../../../packages/core/session/src/index.ts'
import Typert from '../../../../../packages/typert/registry/src/index.ts'
import RemoteAccess from '../../../../../packages/api/remote-access/src/index.ts'
import Gateway from '../../../../../packages/api/gateway/src/index.ts'
import { Peer } from '../../../../../packages/client/connection/src/peer.ts'

/**
 * Mount the production identity service; dispose it before deleting the test-owned directory.
 * @param t - test context that owns teardown.
 * @param root - temporary directory owned by this fixture.
 * @returns real services, a parent agent with its Session, child publication and authorized reads.
 */
export async function identityFixture(t, root) {
  const ctx = new Context()
  t.after(async () => {
    try { await ctx.fiber.dispose() }
    finally { await rm(root, { recursive: true, force: true, maxRetries: 5 }) }
  })
  const config = join(root, 'identity.cordis.yml')
  await writeFile(config, JSON.stringify([
    { name: 'cordis:storage' }, { name: 'cordis:json', config: { root } },
    { name: 'cordis:domain', config: { backend: 'json' } }, { name: 'cordis:sessions' },
    { name: 'cordis:typert' }, { name: 'cordis:access' }, { name: 'cordis:gateway' },
    { name: new URL('../lib/agent-identity.js', import.meta.url).href },
  ]))
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, storage: Storage, json: StorageJson,
    domain: StorageDomain, sessions: Sessions, typert: Typert, access: RemoteAccess, gateway: Gateway })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  assert.ok(ctx.get('expertIdentity'), 'Loader must publish the actual expert identity service')
  const session = ctx.sessions.create('parent', { meta: { cwd: root, createdAt: 100 } })
  const parent = { id: session.id, session, ctx, status: 'idle' }
  const peer = new Peer(ctx, { principal: { kind: 'owner' } })
  let children = 0
  return {
    ctx, parent,
    child: id => ctx.sessions.create(id, { meta: { cwd: root, createdAt: 200 + children++, parentSession: session.id, origin: 'subagent' } }),
    read: childSessionId => ctx.typertGateway.invoke({ peer, namespace: 'expertIdentity', method: 'read', args: { childSessionId } }),
  }
}
