/** The real Gateway resolves the Session and supplies the Peer to each reviewed Git method. */
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import { Peer } from '@deepseek-ai/dsh-client-connection'
import { expect, it, onTestFinished } from 'vitest'
import { git, openHost } from '../harness.host.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'git-test-guest': { kind: 'git-test-guest' } }
}

it('checks owner authority even after a role grant, binds the confirmation to its connection and rejects scope overrides', async () => {
  const h = await openHost({ gitTimeoutMs: 60_000 })
  onTestFinished(h.dispose)
  const { ctx } = h
  await ctx.plugin(RemoteAccess)
  await ctx.plugin(Gateway)
  git(h.workspace, 'init', '--initial-branch=topic')
  await writeFile(join(h.workspace, 'selected.txt'), 'review\n')
  const original = new Peer(ctx, { principal: { kind: 'owner' } })
  const other = new Peer(ctx, { principal: { kind: 'owner' } })
  const guest = new Peer(ctx, { principal: { kind: 'git-test-guest' } })
  const invoke = (peer: Peer, method: string, args: Record<string, unknown>) => ctx.typertGateway.invoke({
    peer, namespace: 'ideGit', method, args: { workspaceFileScopeId: h.scope.sessionId, ...args },
  })
  ctx.remoteAccess.registerPolicy('git-test-guest', { bindings: () => [{
    role: { name: 'test-git-access', resource: 'session', actions: ['ideGit/preview', 'ideGit/confirm'] },
    resource: { kind: 'session', id: h.scope.sessionId },
  }] })
  const request = { kind: 'stage', paths: ['selected.txt'] }
  await expect(invoke(guest, 'preview', { request })).rejects.toMatchObject({ code: 'ide-host/denied' })
  await expect(invoke(original, 'preview', { request, root: h.root })).rejects.toMatchObject({ code: 'gateway/arguments-invalid' })
  const proposal = await invoke(original, 'preview', { request })
  if (!proposal || typeof proposal !== 'object' || !('id' in proposal) || typeof proposal.id !== 'string') throw new Error('Missing review id')
  const { id } = proposal
  await expect(invoke(guest, 'confirm', { id })).rejects.toMatchObject({ code: 'ide-host/denied' })
  await expect(invoke(other, 'confirm', { id })).rejects.toMatchObject({ code: 'ide-git/review-expired' })
  await expect(invoke(original, 'confirm', { id, paths: ['different.txt'] })).rejects.toMatchObject({ code: 'gateway/arguments-invalid' })
  expect(git(h.workspace, 'diff', '--cached', '--name-only')).toBe('')
  await expect(invoke(original, 'confirm', { id })).resolves.toEqual({ kind: 'stage', commit: null })
}, 90_000)
