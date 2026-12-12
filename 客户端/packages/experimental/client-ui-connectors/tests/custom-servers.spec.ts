/** Custom MCP edits preserve other servers and use revision checks before mutating configuration. */
import { Context } from '@deepseek-ai/cordis'
import { expect, it, onTestFinished } from 'vitest'

it('refuses a stale custom-server save without changing any other server', async () => {
  const url = new URL('../src/server-form.ts', import.meta.url).href
  const form = await import(/* @vite-ignore */ url).catch(() => undefined)
  expect(form?.replaceServer, 'custom-server revision editor exists').toBeTypeOf('function')
  const current = { retained: { transport: 'stdio', command: 'retained.exe', env: { KEEP: 'unchanged' } } }
  expect(() => form.replaceServer(current, 'stale', 'new', { transport: 'streamable-http', url: 'https://example.com/mcp' })).toThrow('changed')
  expect(current).toEqual({ retained: { transport: 'stdio', command: 'retained.exe', env: { KEEP: 'unchanged' } } })
})
