import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { mountRuntime } from './setup.ts'

describe('explicit PTC output', () => {
  it('discards an unrequested completion before validating JSON while preserving printed output', async () => {
    const ctx = new Context()
    const { runtime } = await mountRuntime(ctx, { executionMode: 'per-call' })
    const result = await runtime.run(runtime.resolve({
      program: 'console.log("visible"); return () => "not JSON"',
      discardCompletion: true, bindings: [],
    }))
    expect(result).toMatchObject({ logs: ['visible'] })
    expect(result.error).toBeUndefined()
    expect(result.value).toBeUndefined()
  })
})
