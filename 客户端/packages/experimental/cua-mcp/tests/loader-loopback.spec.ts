/** REAL Loader, retained Node objects and MCP SDK over actual localhost sockets. */
import { expect, it } from 'vitest'
import { fixture } from './fixtures/host.ts'

it('serves retained app/window objects and screenshots without a model adapter or base/Web', { timeout: 30000 }, async () => {
  const { ctx, adapter, client } = await fixture()
  const listed = await client.listTools()
  expect(listed.tools.map(tool => tool.name)).toEqual(['cua_get_api_reference', 'cua_run_code', 'cua_reset'])
  const reference = await client.callTool({ name: 'cua_get_api_reference', arguments: {} })
  expect(JSON.stringify(reference)).toContain('getApp')
  const first = await client.callTool({ name: 'cua_run_code', arguments: { code: 'var app = await cua.getApp("17"); var win = await app.getWindow(7); await win.click(0); console.log(await win.getAXState({emit:false}));' } })
  expect(first.isError).not.toBe(true)
  expect(JSON.stringify(first)).toContain('Count: 1')
  const second = await client.callTool({ name: 'cua_run_code', arguments: { code: 'await win.click(0); console.log(await win.getAXState({emit:false})); await win.getScreenshot();' } })
  expect(second.isError).not.toBe(true)
  expect(JSON.stringify(second)).toContain('Count: 2')
  expect(second.content.some(block => block.type === 'image' && block.mimeType === 'image/png')).toBe(true)
  const unknown = await client.callTool({ name: 'not_cua', arguments: {} })
  expect(unknown.isError).toBe(true)
  expect(adapter.agent.session.snapshotEvents().some(event => event.type === 'request/header')).toBe(false)
  expect(ctx.get('webServer')).toBeUndefined()
  await client.callTool({ name: 'cua_reset', arguments: {} })
  const cleared = await client.callTool({ name: 'cua_run_code', arguments: { code: 'console.log(typeof win)' } })
  expect(JSON.stringify(cleared)).toContain('undefined')
  await adapter.dispose()
  expect(ctx.agents.list()).toEqual([])
})
