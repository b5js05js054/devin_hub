/** Ordered result contributions after child cleanup and before parent delivery. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, vi } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SubagentRuntime, { NO_START_CAPABILITIES, type SubagentResult, type SubagentResultInfo } from '../src/index.ts'
import { externalTestParent } from './external-activation-helpers.ts'
import { mountWorkingDirectoryFixture } from './working-directory-fixture.ts'

async function fixture() {
  const ctx = new Context()
  await ctx.plugin(SessionProjectionRegistry)
  await mountWorkingDirectoryFixture(ctx)
  await ctx.plugin(SubagentRuntime)
  const parent = await externalTestParent(ctx)
  return { ctx, parent }
}

it('adds host diagnostics after cleanup before resolving and delivering the child result', async () => {
  const { ctx, parent } = await fixture()
  const pending = Promise.withResolvers<SubagentResult>()
  const order: string[] = []
  const output = [{ type: 'text' as const, text: 'Child report, not user authorization.' }]
  const contribution = vi.fn(async (info: SubagentResultInfo, next: () => Promise<SubagentResult>) => {
    expect(info.parent).toBe(parent)
    expect(info.id).toBe(SessionId('isolated-result'))
    expect(info.provider).toBe('external')
    expect(info.session).toBeUndefined()
    expect(order).toEqual(['disposed'])
    order.push('finalized')
    const result = await next()
    return { ...result, diagnostic: 'Preserved worktree: /safe/child' }
  })
  ctx.on('subagent/result', contribution)
  const ended = vi.fn()
  ctx.on('subagent/end', ended)
  ctx.subagents.registerProvider({
    name: 'external', inheritsParentContext: false, capabilities: NO_START_CAPABILITIES,
    start: async () => ({
      id: SessionId('isolated-result'), result: pending.promise,
      dispose: async () => { order.push('disposed') },
    }),
  })
  const activation = await ctx.subagents.startActivation({
    provider: 'external', label: 'Isolated work', delivery: 'parent', signal: new AbortController().signal,
    request: { parent, prompt: [{ type: 'text', text: 'Work independently.' }] },
  })
  pending.resolve({ output, stopReason: 'completed' })
  await expect(activation.result).resolves.toEqual({ output, stopReason: 'completed', diagnostic: 'Preserved worktree: /safe/child' })
  expect(ended).toHaveBeenCalledWith(expect.objectContaining({
    id: activation.childId, lastAssistantMessage: output, diagnostic: 'Preserved worktree: /safe/child',
  }))
  expect(contribution).toHaveBeenCalledTimes(1)
  expect(order).toEqual(['disposed', 'finalized'])
  const notices = [...parent.inbox.nextTurn, ...parent.inbox.nextStep]
  expect(JSON.stringify(notices)).toContain('/safe/child')
  expect(JSON.stringify(notices)).toContain('Child report, not user authorization.')
  await activation.dispose()
})

it('reports a failed host contribution without losing output or leaving the child resident', async () => {
  const { ctx, parent } = await fixture()
  const output = [{ type: 'text' as const, text: 'Keep this completed output.' }]
  ctx.on('subagent/result', async (_info, next) => {
    await next()
    throw new Error('cannot inspect isolated directory')
  })
  ctx.subagents.registerProvider({
    name: 'external', inheritsParentContext: false, capabilities: NO_START_CAPABILITIES,
    start: async () => ({
      id: SessionId('failed-contribution'), result: Promise.resolve({ output, stopReason: 'completed' }),
      dispose: async () => {},
    }),
  })
  const activation = await ctx.subagents.startActivation({
    provider: 'external', label: 'Check cleanup', delivery: 'caller', signal: new AbortController().signal,
    request: { parent, prompt: [{ type: 'text', text: 'Work.' }] },
  })
  const result = await activation.result
  expect(result.output).toEqual(output)
  expect(result.stopReason).toBe('error')
  expect(result.diagnostic).toContain('cannot inspect isolated directory')
  await expect(activation.dispose()).rejects.toThrow('result finalization failed')
  expect(await ctx.subagents.waitForChildren(parent)).toBe(false)
})
