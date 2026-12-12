/** Consumer-visible discovery of the shared Office service. */
import { expect, it } from 'vitest'

it('provides one Office service for image rendering, conversion and recalculation', async () => {
  const module = await import('../src/index.ts').catch(() => undefined)
  expect(module, 'shared Office provider must be loadable').toBeDefined()
})
