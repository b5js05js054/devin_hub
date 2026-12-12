import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { mountRuntime } from './setup.ts'

describe('VM Script execution', () => {
  it('retains native script declarations only with explicit persistence and supports top-level await', async () => {
    const { runtime } = await mountRuntime(new Context(), { executionMode: 'vm-script', scriptPersistence: true })
    const owner = {}
    const run = (program: string) => runtime.run(runtime.resolve({ program, bindings: [], stateOwner: owner }))
    expect(await run('let total: number = await Promise.resolve(7); total')).toMatchObject({ logs: [], value: 7 })
    expect(await run('total += 2; total')).toMatchObject({ logs: [], value: 9 })
    expect((await run('let total = 11;')).error?.kind).toBe('exception')
    await runtime.release(owner)
    expect(await run('typeof total')).toMatchObject({ logs: [], value: 'undefined' })
  })

  it('runs a fresh Script per call when persistence is omitted', async () => {
    const { runtime } = await mountRuntime(new Context(), { executionMode: 'vm-script' })
    const owner = {}
    await runtime.run(runtime.resolve({ program: 'let privateValue = 1;', bindings: [], stateOwner: owner }))
    expect(await runtime.run(runtime.resolve({ program: 'typeof privateValue', bindings: [], stateOwner: owner }))).toMatchObject({ logs: [], value: 'undefined' })
  })
})
