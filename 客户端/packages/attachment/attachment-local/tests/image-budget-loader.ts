/** Source-plane Loader fixture with real attachments, credentials, and both model callers. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import type { ModuleLoaderV2 } from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import LocalCredentialProvider from '@deepseek-ai/dsh-credentials-local'
import LlmRuntime, { BlockAssembler } from '@deepseek-ai/dsh-llm'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import * as DeepSeek from '@deepseek-ai/dsh-llm-deepseek-api-key'
import DeepSeekAuth from '@deepseek-ai/dsh-deepseek-auth'
import * as PiAi from '@deepseek-ai/dsh-llm-pi-ai'
import { onTestFinished, vi } from 'vitest'
import LocalAttachmentStore from '../src/index.ts'

export const IMAGE_KEY = 'ATTACHMENT_BUDGET_LOADER_KEY'

export async function composition() {
  const root = await mkdtemp(join(tmpdir(), 'dsh-attachment-loader-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
    await rm(root, { recursive: true, force: true })
  })
  vi.stubEnv('DSH_HOME', root)
  vi.stubEnv(IMAGE_KEY, '')
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    '- id: llm', '  name: test-llm',
    '- id: auth', '  name: test-auth',
    '- id: credentials', '  name: test-credentials',
    `  config: ${JSON.stringify({ dshHome: root, watch: false })}`,
    '- id: images', '  name: test-images', `  config: ${JSON.stringify({ dshHome: root })}`,
    '- id: deepseek', '  name: test-deepseek',
    `  config: ${JSON.stringify({ apiKeyEnv: IMAGE_KEY, baseURL: 'https://deepseek.example/anthropic', models: [{ id: 'vision', inputModalities: ['text', 'image'], imageMaxBytes: 1000 }] })}`,
    '- id: pi', '  name: test-pi',
    `  config: ${JSON.stringify({ providers: { 'image-gateway': { api: 'openai-completions', apiKeyEnv: IMAGE_KEY, baseURL: 'https://pi.example/v1', requestImageMaxBytes: 1000, maxRequestImageBytes: 8000, requestImageBudgetCount: 1, models: [{ id: 'vision', input: ['text', 'image'] }] } } })}`,
    '',
  ].join('\n'))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  ctx.loader.builtins.include = Include
  const modules = new Map<string, unknown>([
    ['test-llm', LlmRuntime], ['test-auth', DeepSeekAuth], ['test-credentials', LocalCredentialProvider],
    ['test-images', LocalAttachmentStore], ['test-deepseek', DeepSeek], ['test-pi', PiAi],
  ])
  const internal: ModuleLoaderV2 = {
    version: 'v2', loadCache: new Map(),
    import: (specifier) => {
      if (!modules.has(specifier)) throw new Error(`Unexpected Loader module: ${specifier}`)
      return Promise.resolve(modules.get(specifier))
    },
    register(): never { throw new Error('Unexpected Node module hook') },
    getOrCreateModuleJob(): never { throw new Error('Unexpected Node module job') },
    resolveSync(): never { throw new Error('Unexpected Node module resolution') },
    load(): never { throw new Error('Unexpected Node module load') },
  }
  ctx.loader.internal = internal
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(configPath).href } })
  await ctx.loader.await()
  return { ctx, root }
}

export async function assemble(ctx: Context, request: GenerateOptions): Promise<BlockAssembler> {
  const assembler = new BlockAssembler()
  for await (const chunk of ctx.llm.stream(request)) assembler.push(chunk)
  return assembler
}

export function providerTransport() {
  const uploads: Uint8Array[] = []
  const piRequests: Record<string, unknown>[] = []
  const deepSeekRequests: Record<string, unknown>[] = []
  const keys: string[] = []
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    const headers = new Headers(init?.headers)
    if (url.endsWith('/files')) {
      if (!(init?.body instanceof Uint8Array)) throw new Error('Expected encoded multipart Files upload')
      const form = await new Request(url, { method: 'POST', headers, body: init.body }).formData()
      const file = form.get('file')
      if (!(file instanceof File)) throw new Error('Expected image file')
      uploads.push(new Uint8Array(await file.arrayBuffer()))
      keys.push(headers.get('x-api-key') ?? '')
      return Response.json({ id: `file-${uploads.length}`, type: 'file', size_bytes: file.size, created_at: '2026-01-01T00:00:00.000Z', filename: file.name, mime_type: file.type })
    }
    if (typeof init?.body !== 'string') throw new Error('Expected JSON model request')
    const parsed: unknown = JSON.parse(init.body)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('Expected JSON model object')
    const body = parsed as Record<string, unknown>
    if (url.endsWith('/chat/completions')) {
      piRequests.push(body)
      keys.push(headers.get('authorization') ?? '')
      const events = [
        { choices: [{ delta: { role: 'assistant', content: '' }, index: 0, finish_reason: null }] },
        { choices: [{ delta: { content: 'ready' }, index: 0, finish_reason: null }] },
        { choices: [{ delta: {}, index: 0, finish_reason: 'stop' }], usage: { prompt_tokens: 3, completion_tokens: 1 } },
      ]
      return new Response(events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n', { headers: { 'content-type': 'text/event-stream' } })
    }
    if (url.endsWith('/messages')) {
      deepSeekRequests.push(body)
      keys.push(headers.get('x-api-key') ?? '')
      const events = [
        { type: 'message_start', message: { id: 'msg-image', model: 'vision', usage: { input_tokens: 3, output_tokens: 1 } } },
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ready' } },
        { type: 'content_block_stop', index: 0 },
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 1 } },
        { type: 'message_stop' },
      ]
      return new Response(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''), { headers: { 'content-type': 'text/event-stream' } })
    }
    throw new Error(`Unexpected model URL: ${url}`)
  })
  return { uploads, piRequests, deepSeekRequests, keys }
}
