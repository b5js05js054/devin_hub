/** Owner-only upload route and bounded body handling are tested through the real service. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, expect, it } from 'vitest'
import { createUploadRoute } from '../src/upload.ts'

const contexts: Context[] = []
afterEach(async () => { for (const ctx of contexts.splice(0)) await ctx.fiber.dispose() })
it('refuses an oversized streamed body before calling the importer and frees its slot', async () => {
  let imports = 0; let releases = 0
  const route = createUploadRoute({ maxUploadBytes: 3,
    claim: () => ({ signal: new AbortController().signal, release: () => { releases++ } }),
    workspace: () => ({ id: 'work', path: process.cwd(), attachSession: async () => {} }),
    import: async () => { imports++; throw new Error('must not import') }, failed: () => {} })
  const response = await route(new Request('http://localhost/api/deepseek-chat-import/archive?workspaceId=work', {
    method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: 'four' }))
  expect(await response.text()).toContain('too-large')
  expect(imports).toBe(0); expect(releases).toBe(1)
})
