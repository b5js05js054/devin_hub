/** Device registration uses a scripted external response, never a real platform or successful account registration. */
import { expect, it } from 'vitest'

it('shows a platform-issued Feishu device page and refuses access_denied without inventing credentials', async () => {
  const module = await import('../src/registration.ts')
  expect(module?.registerApp, 'Lark bot creation must implement its device flow').toBeTypeOf('function')
  const pages: { url: string; userCode: string; expiresAt: number }[] = []
  let requests = 0
  const answers = [
    { device_code: 'test-device', user_code: 'TEST-ONLY', interval: 1, expire_in: 60,
      verification_uri_complete: 'https://open.feishu.cn/page/launcher?user_code=TEST-ONLY' },
    { error: 'access_denied' },
  ]
  const run = module.registerApp({
    platform: 'feishu', name: 'Offline test', items: { scopes: [], events: [], callbacks: [] },
    signal: new AbortController().signal, now: () => 1000,
    post: async () => { requests += 1; return answers.shift() },
    delay: async () => {}, onPage: (page: typeof pages[number]) => { pages.push(page) },
  })
  await expect(run).rejects.toMatchObject({ code: 'denied' })
  expect(requests).toBe(2)
  expect(pages).toHaveLength(1)
  expect(pages[0]).toMatchObject({ userCode: 'TEST-ONLY', expiresAt: 61000 })
  expect(new URL(pages[0]!.url).origin).toBe('https://open.feishu.cn')
})
