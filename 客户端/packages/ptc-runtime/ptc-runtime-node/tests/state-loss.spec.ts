import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { mountRuntime } from './setup.ts'

describe('retained environment loss', () => {
  it('reports exact owner once after timeout cleanup and recreates an empty environment', async () => {
    const ctx = new Context()
    const { runtime } = await mountRuntime(ctx, { executionMode: 'persistent-in-memory' })
    const owner = {}
    const losses: object[] = []
    ctx.on('ptc-runtime/state-lost', loss => { losses.push(loss.owner) })
    const run = (program: string, timeoutMs = 5000) => runtime.run(runtime.resolve({ program, bindings: [], stateOwner: owner, timeoutMs }))
    await run('let resource = { ready: true };')
    expect((await run('while (true) {}', 30)).error?.kind).toBe('timeout')
    expect(losses).toEqual([owner])
    expect(await run('console.log(typeof resource)')).toMatchObject({ logs: ['undefined'] })
  })
})
