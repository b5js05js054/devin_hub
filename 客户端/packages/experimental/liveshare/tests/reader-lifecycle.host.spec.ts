/** A permission revocation fences already-open readers; HMR withdraws the actual registrations. */
import { expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'
import { composition } from './composition.ts'
import { parseGatewayFrame, type ShareRpcResFrame } from '@deepseek-ai/dsh-experimental-liveshare-protocol'

const alice = { providerId: 'fixture', tenantId: 'local', subjectId: 'alice' }

it('projects a remote Session and erases retained content on revocation or Host unload', async () => {
  const { ctx, root } = await composition()
  const source = await ctx.agents.create({ sessionId: SessionId('reader-lifecycle'), meta: { cwd: root }, agentOptions: { provider: 'owner', model: 'private' } })
  const shares = ctx.liveshareShares
  const share = await shares.create({ sessionId: source.agent.id })
  await shares.grant({ shareId: share.shareId, actor: alice, permissions: { read: true, write: false, fork: false } })
  const reader = shares.connect(share.shareId, alice)
  const open = decode(await reader.exchange(JSON.stringify({ type: 'share-rpc', id: 9, actor: alice, body: { op: 'stream-open', id: 1, endpoint: 'session/follow', args: { request: { address: { kind: 'session', sessionId: source.agent.id } } } } })))
  expect(open).toMatchObject({ status: 200, body: { ok: true } })
  const next = () => reader.exchange(JSON.stringify({ type: 'share-rpc', id: 10, actor: alice, body: { op: 'stream-next', id: 1 } }))
  expect(decode(await next())).toMatchObject({ status: 200, body: { ok: true, value: { done: false, value: { type: 'snapshot', header: { id: source.agent.id } } } } })
  const pending = next()
  await shares.revoke({ shareId: share.shareId, actor: alice })
  expect(decode(await pending)).toMatchObject({ status: 403 })
  expect(reader.peer.signal.aborted).toBe(true)
  await shares.grant({ shareId: share.shareId, actor: alice, permissions: { read: true, write: false, fork: false } })
  const current = shares.connect(share.shareId, alice)
  const clientModule = await import('../src/client/index.ts')
  const client = new Context()
  try {
    await client.plugin(clientModule)
    const projection = client.liveshareClient.open({ actor: alice, closed: current.peer.signal,
      exchange: (text, signal) => current.exchange(text, signal) }, source.agent.id)
    await projection.ready
    expect(projection.state.getSnapshot()).toMatchObject({ phase: 'live', header: { id: source.agent.id } })
    await projection.close()
    expect(projection.state.getSnapshot()).toEqual({ phase: 'closed', records: [] })
    const reopened = client.liveshareClient.open({ actor: alice, closed: current.peer.signal,
      exchange: (text, signal) => current.exchange(text, signal) }, source.agent.id)
    await reopened.ready
    const fiber = [...ctx.loader.entries()].find(row => row.options.id === 'liveshare')!.fiber!
    await fiber.dispose()
    expect(current.peer.signal.aborted).toBe(true)
    expect(reopened.state.getSnapshot()).toEqual({ phase: 'closed', records: [] })
    expect(ctx.get('liveshareShares')).toBeUndefined()
    expect(() => shares.connect(share.shareId, alice)).toThrow()
    await reopened.close()
  } finally { await client.fiber.dispose() }
}, 30000)

it('leaves LiveShare disabled without an enabled Loader row', async () => {
  const { ctx } = await composition(true)
  expect(ctx.get('liveshareShares')).toBeUndefined()
}, 30000)

function decode(text: string): ShareRpcResFrame {
  const frame = parseGatewayFrame(text)
  if (!frame) throw new Error('Host returned an invalid LiveShare response.')
  return frame
}
