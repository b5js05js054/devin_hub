/** Manager rejects ambiguous grant ownership and non-owner management before side effects. */
import { Context } from '@deepseek-ai/cordis'
import Tools from '@deepseek-ai/dsh-tools'
import Prompt from '@deepseek-ai/dsh-system-prompt'
import { expect, it, onTestFinished } from 'vitest'
import Manager from '../src/index.ts'

it('refuses duplicate OAuth credential ownership before mounting either server', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Prompt)
  await ctx.plugin(Tools)
  const shared = { transport: 'streamable-http', url: 'https://example.invalid/mcp', enabled: false, oauth: { credentialKey: 'mcp-client/shared' } }
  await expect(ctx.plugin(Manager, { servers: { first: shared, second: shared } }).await()).rejects.toThrow('already assigned')
  expect(ctx.tools.schemas()).toEqual([])
})

it('rejects malformed OAuth and cross-transport configuration without publishing tools', async () => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  await ctx.plugin(Prompt)
  await ctx.plugin(Tools)
  await expect(ctx.plugin(Manager, { servers: { local: { transport: 'stdio', command: 'unused', enabled: false, oauth: { credentialKey: 'mcp-client/local' } } } }).await()).rejects.toThrow('OAuth requires')
  expect(ctx.tools.schemas()).toEqual([])
})
