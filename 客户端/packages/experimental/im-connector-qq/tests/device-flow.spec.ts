/** QQ binding only receives scripted platform responses; no account or real QR task is created. */
import { expect, it } from 'vitest'

it('shows only a returned task page and aborts pending QQ binding without creating a bot', async () => {
  const module = await import('../src/binding.ts')
  expect(module?.bindBot, 'QQ bot creation must implement its binding flow').toBeTypeOf('function')
  const controller = new AbortController()
  const pages: string[] = []
  let requests = 0
  const reason = new Error('Test user cancelled binding')
  const run = module.bindBot({
    signal: controller.signal,
    post: async () => {
      requests += 1
      return requests === 1 ? { retcode: 0, data: { task_id: 'offline-test' } } : { retcode: 0, data: { status: 1 } }
    },
    delay: async () => { controller.abort(reason); throw reason },
    onPage: (url: string) => { pages.push(url) },
  })
  await expect(run).rejects.toBe(reason)
  expect(requests).toBe(2)
  expect(pages).toEqual(['https://q.qq.com/qqbot/openclaw/connect.html?task_id=offline-test&source=dsh-qqbot&_wv=2'])
})
