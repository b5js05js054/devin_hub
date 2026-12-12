/**
 * Public HTTP requests exercise rc7 intercept precedence and multipart adoption without network access.
 * 公共 HTTP 请求验证 rc7 拦截配置优先级与 multipart 转换；传输只返回本地 Response。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Http from '@deepseek-ai/cordis-plugin-http'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

describe('HTTP on Cordis rc7', () => {
  it('applies context intercepts and lets a request replace headers without merging stale credentials', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Http, { headers: { 'x-service': 'service' } })
    expect(ctx.get('http'), 'Loader HTTP class provides the HTTP service').toBeDefined()
    ctx.on('http/fetch', async (_url, init) => {
      return Response.json(Object.fromEntries(new Http.undici.Headers(init.headers)))
    })
    const scoped = ctx.intercept('http', { headers: { 'x-intercept': 'intercept' } })
    const intercepted = await scoped.http.get<Record<string, string>>('https://offline.invalid/read')
    expect(intercepted['x-intercept']).toBe('intercept')
    expect(intercepted['x-service']).toBeUndefined()
    const requested = await scoped.http.get<Record<string, string>>('https://offline.invalid/read', { headers: { 'x-request': 'request' } })
    expect(requested['x-request']).toBe('request')
    expect(requested['x-intercept']).toBeUndefined()
  })

  it('encodes global FormData as multipart bytes accepted by the actual HTTP fetch implementation', async () => {
    const ctx = new Context()
    contexts.push(ctx)
    await ctx.plugin(Http)
    expect(ctx.get('http'), 'Loader HTTP class provides the HTTP service').toBeDefined()
    ctx.on('http/fetch', async (url, init) => {
      const request = new Http.undici.Request(url, init)
      return Response.json({ type: request.headers.get('content-type'), body: await request.text() })
    })
    const form = new FormData()
    form.append('image_type', 'message')
    form.append('image', new File([new Uint8Array([1, 2, 3])], 'offline.png'))
    const result = await ctx.http.post<{ type: string; body: string }>('https://offline.invalid/upload', form)
    expect(result.type).toMatch(new RegExp('^multipart/form-data; boundary='))
    expect(result.body).toContain('name="image_type"')
    expect(result.body).toContain('filename="offline.png"')
    expect(result.body).not.toContain('[object FormData]')
  })
})
