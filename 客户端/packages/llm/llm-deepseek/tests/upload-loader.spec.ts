/** Loader composes the real provider, local image codec, upload store, and runtime; only HTTP is replaced. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import LlmRuntime, { createUserMessage } from '@deepseek-ai/dsh-llm'
import LocalAttachmentStore from '@deepseek-ai/dsh-attachment-local'
import * as Provider from '@deepseek-ai/dsh-llm-deepseek-api-key'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'
import { expect, it, onTestFinished, vi } from 'vitest'
import { assemble } from './assemble.ts'
import { sourceModuleLoader, sse, textEvents, uploadedForm } from './helpers.ts'

it('retries a Files throttle before inference through the real Loader provider path', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-upload-loader-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('DSH_HOME', root)
  vi.stubEnv('UPLOAD_LOADER_KEY', 'test-key')
  let uploads = 0
  const requests: Record<string, unknown>[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString()
    if (url.endsWith('/files')) {
      uploads++
      if (uploads === 1) return new Response('busy', { status: 429, headers: { 'retry-after': '0.001' } })
      const file = (await uploadedForm(init)).get('file')
      if (!(file instanceof File)) throw new Error('missing uploaded image')
      return Response.json({ id: 'file-uploaded', type: 'file', size_bytes: file.size, created_at: new Date().toISOString(), filename: file.name, mime_type: file.type })
    }
    if (url.endsWith('/messages') && typeof init?.body === 'string') {
      requests.push(JSON.parse(init.body) as Record<string, unknown>)
      return new Response(sse(textEvents), { headers: { 'content-type': 'text/event-stream' } })
    }
    throw new Error(`unexpected provider URL ${url}`)
  })
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    '- id: llm', '  name: test-llm',
    '- id: auth', '  name: test-auth',
    '- id: images', '  name: test-attachments', '  config:', `    dshHome: ${JSON.stringify(root)}`,
    '- id: provider', '  name: test-deepseek', '  config:',
    '    apiKeyEnv: UPLOAD_LOADER_KEY', '    baseURL: https://api.example/anthropic',
    '    fileUploadConcurrency: 2', '    fileUploadMaxRetries: 1', '    fileUploadRetryDelayMs: 1',
    '',
  ].join('\n'))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['test-llm', LlmRuntime], ['test-auth', DeepSeekAuth],
    ['test-attachments', LocalAttachmentStore], ['test-deepseek', Provider],
  ])
  ctx.loader.internal = sourceModuleLoader(async (name) => {
    if (!modules.has(name)) throw new Error(`unexpected module ${name}`)
    return modules.get(name)
  })
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  const attachment = await ctx.attachments.saveImage({
    data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', 'base64'), mediaType: 'image/png',
  })
  const result = await assemble(ctx, { model: 'deepseek-flash', messages: [createUserMessage({ source: { kind: 'user' }, content: [{ type: 'image', attachment }] })] })
  expect(result.finish).toEqual({ kind: 'stop' })
  expect(result.message.content).toEqual([{ type: 'text', text: 'Hello 世界' }])
  expect(uploads).toBe(2)
  expect(JSON.stringify(requests)).toContain('file-uploaded')
  expect(JSON.stringify(requests)).not.toContain('base64')
  await ctx.fiber.dispose()
  expect(ctx.get('llm')).toBeUndefined()
})
