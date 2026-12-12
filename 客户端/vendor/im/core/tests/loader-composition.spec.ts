/**
 * Offline rc7 Loader composition: real service/module exports, intake ownership and contribution teardown.
 * 离线 rc7 Loader 组合：验证真实服务导出、接收上下文归属及贡献注销，不连接平台。
 */
import { afterEach, describe, expect, it } from 'vitest'
import { Context, FiberState } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import * as Http from '@deepseek-ai/cordis-plugin-http'
import * as Core from '@deepseek-ai/cordis-plugin-im-core'
import * as Markdown from '@deepseek-ai/cordis-plugin-im-markdown'
import * as Testkit from '@deepseek-ai/cordis-plugin-im-core/testing'

const contexts: Context[] = []

afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.fiber.dispose()
})

/**
 * Mount actual ESM namespaces through Loader's public builtin module resolver.
 * 通过 Loader 的内建模块解析入口挂载真实 ESM 命名空间。
 * @returns An isolated Loader context owned by this test. / 由本测试负责销毁的 Loader 上下文。
 */
async function load() {
  const ctx = new Context()
  contexts.push(ctx)
  await ctx.plugin(Loader)
  ctx.loader.builtins.http = Http
  ctx.loader.builtins.satori = Core
  ctx.loader.builtins.markdown = Markdown
  class OfflineAdapter extends Testkit.FakeAdapter {
    constructor(owner: Context) {
      super(owner, { selfId: 'offline', modes: { text: Testkit.createTextMode() } })
    }
  }
  ctx.loader.builtins.fake = { default: OfflineAdapter }
  return ctx
}

describe('IM modules through the rc7 Loader', () => {
  it('resolves the service default export before activating dependent markdown and withdraws its contribution', async () => {
    expect(Core.Satori, 'fixed IM service export is available to Loader').toBeTypeOf('function')
    expect(Testkit.FakeAdapter, 'offline testkit preserves the real adapter pipeline').toBeTypeOf('function')
    const { FakeAdapter } = Testkit
    const ctx = await load()
    const markdown = await ctx.loader.create({ name: 'cordis:markdown' })
    expect(ctx.loader.resolve(markdown).fiber?.state).toBe(FiberState.PENDING)
    await ctx.loader.create({ name: 'cordis:http' })
    await ctx.loader.create({ name: 'cordis:satori' })
    const adapter = await ctx.loader.create({ name: 'cordis:fake' })
    await ctx.loader.await()
    await ctx.loader.resolve(adapter).fiber!.await()

    const bot = ctx.bots.find((candidate): candidate is Testkit.FakeAdapter => candidate instanceof FakeAdapter)
    expect(bot).toBeDefined()
    if (!bot) throw new Error('Loader did not activate the offline adapter')
    const target: Core.Target = { chat: { id: 'offline-chat', type: 'direct' } }
    const rendered = await bot.render(target, Markdown.markdown('**ready**'))
    expect(rendered.payloads).toEqual([{ mode: 'text', text: 'ready' }])

    await ctx.loader.resolve(markdown).fiber!.dispose()
    const fallback = await bot.render(target, Markdown.markdown('**ready**'))
    expect(fallback.payloads).toEqual([{ mode: 'text', text: '**ready**' }])
    expect(fallback.report.degraded).toMatchObject([{ tag: 'markdown' }])
  })

  it('gives intake listeners the actual rc7 root and removes a Loader-owned observer on disposal', async () => {
    expect(Core.Satori, 'fixed IM service export is available to Loader').toBeTypeOf('function')
    expect(Testkit.FakeAdapter, 'offline testkit preserves the real adapter pipeline').toBeTypeOf('function')
    const { FakeAdapter } = Testkit
    const ctx = await load()
    await ctx.loader.create({ name: 'cordis:satori' })
    const adapter = await ctx.loader.create({ name: 'cordis:fake' })
    await ctx.loader.await()
    await ctx.loader.resolve(adapter).fiber!.await()
    const bot = ctx.bots.find((candidate): candidate is Testkit.FakeAdapter => candidate instanceof FakeAdapter)
    if (!bot) throw new Error('Loader did not activate the offline adapter')
    const received: Core.Session[] = []
    ctx.loader.builtins.observer = {
      name: 'offline-im-observer',
      inject: ['satori'],
      apply(owner: Context) {
        owner.on('satori/receive', (session) => { received.push(session) })
      },
    }
    const observer = await ctx.loader.create({ name: 'cordis:observer' })
    await ctx.loader.await()
    const session = bot.session({
      type: 'message',
      message: {
        id: 'one',
        chat: { id: 'offline-chat', type: 'direct' },
        sender: { id: 'user' },
        content: Core.h('message', Core.h('p', 'hello')),
        mentions: { self: false, all: false, users: [] },
        referrer: undefined,
        time: 1,
      },
    })
    await bot.receive(session)
    expect(received).toHaveLength(1)
    expect(received[0]!.app).toBe(ctx.root)
    expect(received[0]!.bot.id).toBe(bot.id)
    expect(received[0]!.message?.id).toBe('one')

    await ctx.loader.resolve(observer).fiber!.dispose()
    await bot.receive(bot.session({ type: 'message' }))
    expect(received).toHaveLength(1)
  })
})
