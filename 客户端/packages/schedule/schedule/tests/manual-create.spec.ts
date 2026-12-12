/** Human creation keeps legacy records and never starts a model. */
import { afterEach, expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { harness, agentFor } from './harness.ts'

const cleanup: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanup.splice(0)) await close() })

it('stores a manually created task for an existing Session without activating it', async () => {
  const { ctx, service, resolve } = await harness()
  cleanup.push(() => ctx.fiber.dispose())
  const agent = agentFor(ctx)
  const task = await service.createManual({
    title: 'Daily release', prompt: 'Check release', after_seconds: 60,
    target: { kind: 'session', sessionId: agent.id },
  })
  expect(task).toMatchObject({ title: 'Daily release', sessionId: SessionId('original'), status: 'active',
    target: { kind: 'session', sessionId: SessionId('original') }, revision: 1 })
  expect(await service.catalog()).toEqual([task])
  expect(resolve).not.toHaveBeenCalled()
  expect(agent.followup).not.toHaveBeenCalled()
})
