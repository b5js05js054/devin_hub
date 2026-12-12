/** Fork through a real Loader tree, current Agent loop, query and JSONL writer. */
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import { expect, it } from 'vitest'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { composition } from './composition.ts'

const message = (text: string) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: 'user' } })

it('forks the running stored prefix into an independent side Session without inheriting pending input', async () => {
  const { ctx, root } = await composition()
  const adapter = new MockAdapter(['hang', textResponse('Side answer')])
  ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
  const workspace = await ctx.workspaceRegistry.create(root, 'Sidechat fixture')
  const source = await ctx.agentLoop.create(SessionId('source'), { provider: 'fixture', model: 'reply' }, { cwd: root })
  await workspace.attachSession(source.id)
  source.followup(message('Investigate this result'))
  await expect.poll(() => adapter.requests.length).toBe(1)
  source.followup(message('Source-only queued work'))
  source.inject(message('Source-only next step'))
  const prefix = source.session.snapshotEvents()
  const fork = await ctx.get('sidechat')?.fork({ sessionId: source.id })
  expect(fork, 'the optional Host must provide sidechat.fork').toMatchObject({ sessionId: expect.any(String) })
  if (fork === undefined) throw new Error('sidechat fork was unavailable')
  const child = ctx.agents.get(fork.sessionId)
  expect(child?.session.header).toMatchObject({ origin: 'side', parentSession: source.id, isSeeded: true, cwd: root })
  if (child === undefined) throw new Error('side Session was not published')
  expect(child.session.inheritedEventCount).toBe(prefix.length)
  expect(child.session.snapshotEvents().slice(0, prefix.length)).toEqual(prefix)
  expect(child.inbox.nextTurn).toEqual([])
  expect(child.inbox.nextStep).toEqual([])
  expect(child.status).toBe('idle')
  expect(adapter.requests).toHaveLength(1)
  expect(source.inbox.nextTurn).toHaveLength(1)
  expect(source.inbox.nextStep).toHaveLength(1)
  expect(ctx.sessionProjections.snapshot(source.session).values.sideConversations).toEqual([child.id])
  child.followup(message('A separate question'))
  await child.whenIdle()
  expect(child.session.deriveMessages().at(-1)).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'Side answer' }] })
  expect(source.status).toBe('running')
  await ctx.sessions.flush(child.session)
  await using stored = await ctx.sessionPersistence.open(child.id, 'read')
  expect(stored.header).toMatchObject({ origin: 'side', parentSession: source.id })
  source.cancel({ kind: 'user' })
  await source.whenIdle()
}, 30_000)
