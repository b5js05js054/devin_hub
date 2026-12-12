import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { mountRuntime } from './setup.ts'

describe('Agent-owned scoped execution', () => {
  it('retains scoped declarations by default, permits redeclaration, and only emits print or explicit return', async () => {
    const { runtime } = await mountRuntime(new Context())
    const owner = {}
    const run = (program: string) => runtime.run(runtime.resolve({ program, bindings: [], stateOwner: owner }))
    expect(await run('const box: { count: number } = { count: 1 }; const count = 2;')).toMatchObject({ logs: [] })
    expect(await run('count + 40')).toMatchObject({ logs: [] })
    expect((await run('count + 40')).value).toBeUndefined()
    expect(await run('const count = 7; box.count += count; console.log(box.count); return { count, total: box.count }')).toMatchObject({
      logs: ['8'], value: { count: 7, total: 8 },
    })
    expect(await run('return { count, total: box.count }')).toMatchObject({ logs: [], value: { count: 7, total: 8 } })
  })
})
