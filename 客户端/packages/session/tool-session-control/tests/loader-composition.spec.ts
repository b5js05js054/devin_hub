/** A real Loader tree exercises controller-owned restoration and durable sender attribution. */
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SessionId, SESSION_FORMAT_VERSION } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import * as plugin from '../src/index.ts'
import { composition } from './composition.ts'

class ReplyAdapter extends LlmAdapter {
  override async * stream(request: GenerateOptions): AsyncIterable<StreamChunk> {
    request.signal?.throwIfAborted()
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'received' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
it('loads the opt-in tool and cold-restores a target in another Workspace before accepting input', async () => {
  const { ctx, root } = await composition()
  expect('default' in plugin).toBe(false)
  expect(ctx.loader.unwrapExports(plugin)).toBe(plugin)
  const pending = [...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined)
  expect(pending.map(entry => entry.options.name)).toEqual([])
  ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new ReplyAdapter()))
  const other = join(root, 'other-workspace')
  await mkdir(other)
  const targetWorkspace = await ctx.workspaceRegistry.create(other, 'Recipient workspace')
  const targetId = SessionId('cold-target')
  await using stored = await ctx.sessionPersistence.create({
    id: targetId, version: SESSION_FORMAT_VERSION, createdAt: 1000, isSeeded: false, cwd: other,
  })
  await stored.flush()
  await stored.close()
  await targetWorkspace.attachSession(targetId)
  const sender = await ctx.agentLoop.create(SessionId('loader-sender'), { provider: 'fixture', model: 'reply' }, { cwd: root })
  expect(ctx.agents.get(targetId)).toBeUndefined()
  const result = await ctx.tools.execute({ name: 'session_send_message', callId: ToolCallId('loader-send'),
    arguments: { session_id: targetId, message: 'Review the result.' }, agent: sender, signal: new AbortController().signal })
  expect(result.isError, JSON.stringify(result)).toBe(false)
  const target = ctx.agents.get(targetId)
  expect(target).toBeDefined()
  if (target === undefined) throw new Error('target was not restored')
  await target.whenIdle()
  const delivered = target.session.snapshotEvents().find(event => event.type === 'user/message' && event.data.source.kind === 'agent-message')
  expect(delivered?.data).toMatchObject({ source: { kind: 'agent-message', form: 'relay', senderSessionId: sender.id },
    content: [{ type: 'text', text: 'Session loader-sender sent a message: ' }, { type: 'text', text: 'Review the result.' }] })
  await ctx.sessions.flush(target.session)
  await using persisted = await ctx.sessionPersistence.open(targetId, 'read')
  const storedRecords = await persisted.read()
  expect(storedRecords.events.some(event => event.type === 'user/message' && event.data.source.kind === 'agent-message')).toBe(true)
}, 30000)

it('leaves the optional tool absent when its Loader row is disabled', async () => {
  const { ctx } = await composition(true)
  expect(ctx.tools.schemas().some(schema => schema.name === 'session_send_message')).toBe(false)
})
