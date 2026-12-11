/** Real plugin-owned identity dependencies for Desktop expert lifecycle fixtures. */
import type { Context } from '@deepseek-ai/cordis'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import Identity from '../bundled-plugins/bailan-expert-orchestrator/lib/agent-identity.js'

/**
 * Mount durable creation identities beside the fixture's existing real Sessions.
 * @param ctx - fixture-owned context with Sessions mounted.
 * @param root - isolated directory removed by the owning test.
 * @returns after the identity service is available.
 */
export async function mountExpertIdentityFixture(ctx: Context, root: string): Promise<void> {
  await ctx.plugin(Storage)
  await ctx.plugin(StorageJson, { root })
  await ctx.plugin(StorageDomain, { backend: 'json' })
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Identity).await()
}
