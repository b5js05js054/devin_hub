/** An owner invocation over real Workspace, JSONL and JSON domain storage. */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Storage from '@deepseek-ai/dsh-storage'
import * as Domain from '@deepseek-ai/dsh-storage-domain'
import * as Json from '@deepseek-ai/dsh-storage-json'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import type { Principal, RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import { onTestFinished } from 'vitest'
import ProjectMemory from '../src/index.ts'

export async function openMemoryHost() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-project-memory-'))
  onTestFinished(() => rm(root, { recursive: true, force: true, maxRetries: 4 }))
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Storage)
  await ctx.plugin(Json, { root })
  await ctx.plugin(Domain, { backend: 'json' })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions') })
  await ctx.plugin(WorkspaceRegistry)
  const mount = () => ctx.plugin(ProjectMemory)
  const fiber = await mount()
  const project = async (name: string) => {
    const path = join(root, name)
    await mkdir(path)
    return (await ctx.workspaceRegistry.create(path)).id
  }
  function caller(principal: Principal) {
    const peer = new Peer(ctx, { principal })
    const invocation: RemoteInvocation = {
      peer, service: 'projectMemory', request: { namespace: 'projectMemory', method: 'test', args: {} },
      signal: peer.signal, async *uplink() {},
    }
    const service = ctx.extend({ invocation }).get('projectMemory')
    if (!service) throw new Error('The project memory plugin did not activate')
    return service
  }
  return { root, ctx, fiber, mount, project, caller, owner: caller({ kind: 'owner' }) }
}
