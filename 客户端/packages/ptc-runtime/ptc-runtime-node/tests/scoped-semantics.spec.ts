/** Observable state semantics of the default scoped evaluator. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import { mountRuntime } from './setup.ts'

it('copies bindings without rebinding prior closures and preserves shared objects across failed calls', async () => {
  const { runtime } = await mountRuntime(new Context())
  const owner = {}
  const run = (program: string, stateOwner = owner) => runtime.run(runtime.resolve({ program, stateOwner, bindings: [] }))
  await run('let count = 1; const box = { count: 1 }; const read = () => count;')
  expect(await run('count = 2; box.count++; return [count, read(), box.count]')).toMatchObject({ value: [2, 1, 2] })
  expect((await run('box.count++; throw new Error("failed after mutation")')).error?.kind).toBe('exception')
  expect(await run('return [count, read(), box.count]')).toMatchObject({ value: [2, 1, 3] })
  expect(await run('return typeof box', {})).toMatchObject({ value: 'undefined' })
  expect((await run('undeclaredName = 1')).error?.kind).toBe('exception')
})

it('finishes actions after log truncation while retaining only the ordered fitting text prefix', async () => {
  const { runtime } = await mountRuntime(new Context(), { maxOutputBytes: 64 })
  const owner = {}
  let actions = 0
  const result = await runtime.run(runtime.resolve({ stateOwner: owner,
    program: 'const box = { done: false }; console.log("界".repeat(100)); await tools.finish({}); box.done = true;',
    bindings: [{ global: 'tools', functions: { finish: async () => { actions++; return null } } }],
  }))
  expect(result.error).toBeUndefined()
  expect(result.outputTruncated).toBe(true)
  expect(result.logs).toEqual(['界'.repeat(20)])
  expect(actions).toBe(1)
  expect(await runtime.run(runtime.resolve({ stateOwner: owner, program: 'return box.done', bindings: [] }))).toMatchObject({ value: true })
  const failed = await runtime.run(runtime.resolve({ stateOwner: owner,
    program: 'console.log("界".repeat(100)); throw new Error("failed after log truncation")', bindings: [],
  }))
  expect(failed.error?.kind).toBe('exception')
  expect(failed.outputTruncated).toBe(true)
})
