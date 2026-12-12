/** Real MCP manager accounts are projected through the shared account stream and withdrawn on disposal. */
import { Context } from '@deepseek-ai/cordis'
import Manager from '@deepseek-ai/dsh-mcp-manager'
import Accounts from '@deepseek-ai/dsh-client-ui-connector-account'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'
import { COPY } from '@deepseek-ai/dsh-linear/src/locales.ts'

it('projects a real managed server into the account stream and withdraws its contribution', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(Tools)
  await ctx.plugin(Manager, { servers: { linear: { transport: 'streamable-http', url: 'https://example.invalid/mcp', enabled: false } } })
  await ctx.plugin(Accounts)
  const url = new URL('../src/index.ts', import.meta.url).href
  const adapter = await import(/* @vite-ignore */ url).catch(() => undefined)
  expect(adapter?.default, 'MCP account adapter is available').toBeTypeOf('function')
  await ctx.plugin(adapter.default)
  const plugin = ctx.plugin({ inject: ['mcpAccounts'], apply(scope: Context) {
    scope.effect(() => scope.mcpAccounts.register({ server: 'linear', packageName: '@deepseek-ai/dsh-linear', copy: COPY }))
  } })
  await plugin
  const signal = new AbortController()
  const stream = ctx.connectorAccounts.watch(signal.signal)[Symbol.asyncIterator]()
  expect((await stream.next()).value.accounts).toMatchObject([{ key: 'mcp:linear', display: { phase: 'unavailable' } }])
  expect(() => ctx.mcpAccounts.register({ server: 'linear', copy: COPY })).toThrow('already registered')
  await plugin.dispose()
  expect((await stream.next()).value.accounts).toEqual([])
  signal.abort()
  await stream.return?.()
})
