/** Grant enforcement uses real Peers/Gateway, not a filtered menu or a test-only executor. */
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { composition } from './composition.ts'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import { parseGatewayFrame, type ShareRpcResFrame } from '@deepseek-ai/dsh-experimental-liveshare-protocol'

const alice = { providerId: 'fixture', tenantId: 'local', subjectId: 'alice' }

it('loads an opt-in service and grants only the selected Session to a remote reader', async () => {
  const { ctx, root } = await composition()
  const source = await ctx.agents.create({ sessionId: SessionId('shared-source'), meta: { cwd: root }, agentOptions: { provider: 'owner', model: 'private' } })
  const foreign = await ctx.agents.create({ sessionId: SessionId('foreign-source'), meta: { cwd: root }, agentOptions: { provider: 'owner', model: 'private' } })
  const shares = ctx.get('liveshareShares')
  expect(typeof shares?.create, 'LiveShare must expose owner-managed shares through its loaded service').toBe('function')
  if (!shares) throw new Error('LiveShare did not load')
  const share = await shares.create({ sessionId: source.agent.id })
  await shares.grant({ shareId: share.shareId, actor: alice, permissions: { read: true, write: false, fork: false } })
  const reader = shares.connect(share.shareId, alice)
  expect(reader.peer.principal.kind).toBe('share-viewer')
  const call = async (sessionId: string) => decode(await reader.exchange(JSON.stringify({ type: 'share-rpc', id: 1, actor: alice, body: { op: 'call', endpoint: 'session/projections', args: { request: { sessionId } } } })))
  expect(await call(source.agent.id)).toMatchObject({ type: 'share-rpc-res', id: 1, status: 200 })
  expect(await call(foreign.agent.id)).toMatchObject({ type: 'share-rpc-res', id: 1, status: 403, body: { ok: false, error: { code: 'remote-access/denied' } } })
}, 30000)

it('keeps conversation write and fork independent and denies tools in the actual executor', async () => {
  const { ctx, root, model } = await composition()
  const source = await ctx.agents.create({ sessionId: SessionId('source-write'), meta: { cwd: root }, agentOptions: { provider: 'owner', model: 'private' } })
  const path = join(root, 'protected.txt')
  await writeFile(path, 'untouched')
  const shares = ctx.liveshareShares
  const share = await shares.create({ sessionId: source.agent.id })
  await shares.grant({ shareId: share.shareId, actor: alice, permissions: { read: false, write: true, fork: false } })
  let reader = shares.connect(share.shareId, alice)
  const call = async (endpoint: string, request: object) => decode(await reader.exchange(JSON.stringify({ type: 'share-rpc', id: 7, actor: alice, body: { op: 'call', endpoint, args: { request } } })))
  const prompt = { sessionId: source.agent.id, requestId: 'viewer-prompt-1', mode: 'queue', content: [{ type: 'text', text: 'Viewer input' }] }
  expect(await call('session/prompt', prompt)).toMatchObject({ status: 200, body: { ok: true } })
  await source.agent.whenIdle()
  expect(model.requests.at(-1)).toMatchObject({ provider: 'viewer', model: 'public' })
  expect(source.agent.model?.current()).toMatchObject({ provider: 'owner', model: 'private' })
  expect(await call('session/projections', { sessionId: source.agent.id })).toMatchObject({ status: 403 })
  expect(await call('liveshareShares/fork', { sessionId: source.agent.id, operationId: 'fork-1' })).toMatchObject({ status: 403 })
  const before = model.requests.length
  await shares.grant({ shareId: share.shareId, actor: alice, permissions: { read: true, write: false, fork: true } })
  reader = shares.connect(share.shareId, alice)
  expect(await call('session/prompt', { ...prompt, requestId: 'source-denied' })).toMatchObject({ status: 403 })
  const forked = await call('liveshareShares/fork', { sessionId: source.agent.id, operationId: 'fork-1' })
  expect(forked).toMatchObject({ status: 200, body: { ok: true } })
  const childId = childIdOf(forked)
  expect(await call('liveshareShares/fork', { sessionId: source.agent.id, operationId: 'fork-1' })).toEqual(forked)
  const child = ctx.agents.get(SessionId(childId))!
  const execute = (agent: typeof child, id: string) => ctx.tools.execute({ agent, callId: ToolCallId(id), name: 'write', arguments: { file_path: path, content: 'escape' }, signal: new AbortController().signal })
  const direct = await execute(child, 'deny-direct')
  expect(direct.isError).toBe(true)
  expect(await readFile(path, 'utf8')).toBe('untouched')
  expect(model.requests).toHaveLength(before)
  expect(await call('session/prompt', { ...prompt, sessionId: childId, requestId: 'child-prompt' })).toMatchObject({ status: 200 })
  await child.whenIdle()
  expect(model.requests.at(-1)).toMatchObject({ provider: 'viewer', model: 'public' })
  await shares.grant({ shareId: share.shareId, actor: alice, permissions: { read: true, write: false, fork: true } })
  reader = shares.connect(share.shareId, alice)
  const count = model.requests.length
  expect(await call('session/prompt', { ...prompt, sessionId: childId, requestId: 'child-regranted' })).toMatchObject({ status: 200 })
  await child.whenIdle()
  expect(model.requests.length).toBe(count + 1)
  const bob = { ...alice, subjectId: 'bob' }
  await shares.grant({ shareId: share.shareId, actor: bob, permissions: { read: true, write: true, fork: true } })
  const other = shares.connect(share.shareId, bob)
  expect(decode(await other.exchange(JSON.stringify({ type: 'share-rpc', id: 8, actor: bob, body: { op: 'call', endpoint: 'session/projections', args: { request: { sessionId: childId } } } })))).toMatchObject({ status: 403 })
  const readerSignal = reader.peer.signal
  await shares.revoke({ shareId: share.shareId, actor: alice })
  expect(readerSignal.aborted).toBe(true)
  expect(await call('session/prompt', { ...prompt, sessionId: childId, requestId: 'revoked' })).toMatchObject({ status: 403 })
  expect((await execute(child, 'deny-after-revoke')).isError).toBe(true)
  expect(await readFile(path, 'utf8')).toBe('untouched')
}, 30000)

function decode(text: string): ShareRpcResFrame {
  const frame = parseGatewayFrame(text)
  if (!frame) throw new Error('Host returned an invalid LiveShare response.')
  return frame
}

function childIdOf(frame: ShareRpcResFrame): SessionId {
  const body = frame.body
  if (typeof body !== 'object' || body === null || !('value' in body)) throw new Error('Fork result has no child.')
  const child = body.value
  if (typeof child !== 'object' || child === null || !('sessionId' in child) || typeof child.sessionId !== 'string')
    throw new Error('Fork result has no Session identity.')
  return SessionId(child.sessionId)
}
