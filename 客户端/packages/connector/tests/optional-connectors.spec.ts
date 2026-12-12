/** Official apps register independently; merely offering the catalog installs no vendor CLI. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'

it.each(['feishu', 'wecom', 'dingtalk', 'tencent-meeting', 'notion', 'tencent-docs', 'linear'])('loads %s only through its explicit plugin entry', async (name) => {
  const url = new URL(`../${name}/src/index.ts`, import.meta.url).href
  const plugin = await import(/* @vite-ignore */ url).catch(() => undefined)
  expect(plugin?.apply, `optional ${name} plugin exists`).toBeTypeOf('function')
  expect(plugin.inject).not.toContain('agentLoop')
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const fiber = ctx.plugin(plugin, {})
  expect(ctx.get('mcpManager')).toBeUndefined()
  await fiber.dispose()
})
