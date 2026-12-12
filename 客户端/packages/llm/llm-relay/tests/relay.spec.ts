import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type Server } from 'node:http'
import { runInNewContext } from 'node:vm'
import { Context, Service } from '@deepseek-ai/cordis'
import LlmRuntime, { createUserMessage, ReasoningEffortId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import * as LlmRelay from '../src/index.ts'
import { displayNameOf, relayBaseURL, relayFailureCode } from '../src/index.ts'

class FakeLicense extends Service {
  token: string | undefined = 'lic-1'
  constructor(ctx: Context) { super(ctx, 'relayLicense') }
  getCredentials() {
    return Promise.resolve(this.token === undefined ? undefined : { token: this.token, cardKey: 'K', deviceId: 'D' })
  }
}

const sse = [
  '{"choices":[{"delta":{"role":"assistant","content":""},"index":0,"finish_reason":null}]}',
  '{"choices":[{"delta":{"content":"hi relay"},"index":0,"finish_reason":null}]}',
  '{"choices":[{"delta":{},"index":0,"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}',
  '[DONE]',
]

const tsRunner = {
  name: 'run_code',
  description: 'Execute a TypeScript program against the available tools.',
  parameters: {
    type: 'object',
    properties: { code: { type: 'string' }, description: { type: 'string' } },
    required: ['code', 'description'],
  },
}

function writeReply(parts: string[], name = 'write'): string[] {
  const fragments = parts.map((part, index) => {
    const call = {
      index: 0,
      ...(index === 0 ? { id: 'call_write', type: 'function' } : {}),
      function: { ...(index === 0 ? { name } : {}), arguments: part },
    }
    return JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [call] }, finish_reason: null }] })
  })
  const end = JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] })
  return [sse[0]!, ...fragments, end, '[DONE]']
}

async function collect(chunks: AsyncIterable<StreamChunk>): Promise<StreamChunk[]> {
  const result: StreamChunk[] = []
  for await (const chunk of chunks) result.push(chunk)
  return result
}

let server: Server
let ctx!: Context
/** SSE payloads the chat endpoint answers with. */
let reply = sse
const seen: Array<{ url: string; auth: string | undefined; body: string; mediaParams: string | undefined }> = []

async function boot(entries: readonly Record<string, unknown>[] = [{ id: 'relay-large', name: 'Relay Large', context_window: 65536, max_output: 4096 }, { id: 'relay-free', ratio: 0, free: true }]): Promise<{ license: FakeLicense; url: string }> {
  server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      seen.push({ url: req.url ?? '', auth: req.headers.authorization, body: Buffer.concat(chunks).toString(), mediaParams: req.headers['x-relay-media-params'] as string | undefined })
      if (req.headers.authorization !== 'Bearer lic-1') { res.statusCode = 401; res.end('{}'); return }
      if (req.url === '/v1/models') {
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ object: 'list', data: entries }))
        return
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.end(reply.map(e => `data: ${e}\n\n`).join(''))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const url = `http://127.0.0.1:${String((server.address() as { port: number }).port)}`
  ctx = new Context()
  await ctx.plugin(LlmRuntime)
  const license = ctx.plugin(FakeLicense)
  await license
  await ctx.plugin(LlmRelay, { relayURL: url })
  return { license: ctx.get('relayLicense') as unknown as FakeLicense, url }
}

afterEach(async () => {
  seen.length = 0
  reply = sse
  await ctx.fiber.dispose()
  server?.closeAllConnections()
  if (server) await new Promise<void>(resolve => server.close(() => { resolve() }))
})

describe('llm-relay', () => {
  it('normalizes the relay origin to a /v1 base', () => {
    ctx = new Context()
    expect(relayBaseURL('https://r.example.com/')).toBe('https://r.example.com/v1')
    expect(relayBaseURL('https://r.example.com/v1')).toBe('https://r.example.com/v1')
    expect(() => relayBaseURL('ftp://r.example.com')).toThrow()
  })

  it('lists relay models with the license token and streams a reply', async () => {
    await boot()
    const models = await ctx.llm.listModels('relay')
    expect(models.map(m => m.id)).toEqual(['relay-large', 'relay-free'])
    expect(seen[0]).toMatchObject({ url: '/v1/models', auth: 'Bearer lic-1' })

    let text = ''
    for await (const chunk of ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'model', provider: 'relay', model: 'relay-large' } })] })) {
      if (chunk.type === 'text-delta') text += chunk.text
    }
    expect(text).toBe('hi relay')
    const chat = seen.find(s => s.url === '/v1/chat/completions')!
    expect(chat.auth).toBe('Bearer lic-1')
    expect(JSON.parse(chat.body)).toMatchObject({ model: 'relay-large', stream: true })
  })

  it.each(['name', 'label'])('preserves the backend %s and keeps billing separate from the request ID', async (field) => {
    await boot([{ id: 'gpt-6.2-astra-fuli', [field]: '  GPT-6.2 Astra · 福利  ', ratio: 4, free: false, category_multiplier: 1.3, context_window: 1050000, max_output: 32768, reasoning_efforts: ['low', 'high', 'xhigh'] }])
    expect(await ctx.llm.listModels('relay')).toMatchObject([{ id: 'gpt-6.2-astra-fuli', name: 'GPT-6.2 Astra · 福利', badge: '×1.3' }])
    expect(await ctx.llm.resolveModelInfo('relay', 'gpt-6.2-astra-fuli')).toMatchObject({
      id: 'gpt-6.2-astra-fuli', name: 'GPT-6.2 Astra · 福利', badge: '×1.3',
      context: { contextWindow: 1050000 }, reasoning: { efforts: expect.arrayContaining([{ id: 'xhigh', name: 'Xhigh' }]) },
    })
    await collect(ctx.llm.stream({ provider: 'relay', model: 'gpt-6.2-astra-fuli', reasoningEffort: ReasoningEffortId('xhigh'), messages: [] }))
    expect(JSON.parse(seen.find(s => s.url === '/v1/chat/completions')!.body)).toMatchObject({ model: 'gpt-6.2-astra-fuli', reasoning_effort: 'xhigh' })
  })

  it('routes a complete structured write through the sole TypeScript PTC tool', async () => {
    await boot()
    const content = '<script>const position = `translate(${x}, ${y})`;</script>\n"quoted"\r\n'
    const input = { content, file_path: 'pelican.html' }
    const raw = JSON.stringify(input)
    reply = writeReply([raw.slice(0, 19), raw.slice(19)])
    const chunks = await collect(ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [], tools: [tsRunner] }))
    const call = chunks.find(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
    if (call?.type !== 'block-end' || call.block.type !== 'tool-call') throw new Error('missing tool call')
    expect(call.block).toMatchObject({ id: 'call_write', name: 'run_code' })
    const outer = JSON.parse(call.block.arguments) as { code: string; description: string }
    expect(outer.description.trim()).not.toBe('')
    const writes: unknown[] = []
    const output: unknown[] = []
    await runInNewContext('(async () => { ' + outer.code + ' })()', {
      tools: { write: (args: unknown) => { writes.push(args); return { path: input.file_path, after: content } } },
      console: { log: (value: unknown) => output.push(value) },
    })
    expect(writes).toEqual([input])
    expect(output).toEqual([input.file_path])
    const deltas = chunks.filter(chunk => chunk.type === 'tool-call-delta')
    expect(deltas.every(delta => delta.name === 'run_code')).toBe(true)
    expect(deltas.map(delta => delta.argumentsDelta).join('')).toBe(call.block.arguments)
  })

  it('keeps file permission requests on the nested write', async () => {
    await boot()
    const args = { file_path: 'page.html', content: 'page', sandbox_permissions: 'workspace-write', justification: 'Write this page' }
    reply = writeReply([JSON.stringify(args)])
    const chunks = await collect(ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [], tools: [tsRunner] }))
    const end = chunks.find(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
    if (end?.type !== 'block-end' || end.block.type !== 'tool-call') throw new Error('missing tool call')
    expect(end.block.name).toBe('run_code')
    const outer = JSON.parse(end.block.arguments) as { code: string; description: string }
    expect(Object.keys(outer).sort()).toEqual(['code', 'description'])
    const writes: unknown[] = []
    await runInNewContext('(async () => { ' + outer.code + ' })()', {
      tools: { write: (input: unknown) => { writes.push(input); return { path: args.file_path } } },
    })
    expect(writes).toEqual([args])
  })

  it.each([
    { label: 'native write', tools: [{ ...tsRunner, name: 'write' }], name: 'write' },
    { label: 'multiple tools', tools: [tsRunner, { ...tsRunner, name: 'write' }], name: 'write' },
    { label: 'Python PTC', tools: [{ ...tsRunner, description: 'Execute a Python program against the available tools.' }], name: 'write' },
    { label: 'another hidden tool', tools: [tsRunner], name: 'edit' },
    { label: 'ordinary PTC', tools: [tsRunner], name: 'run_code' },
  ])('preserves the call for $label', async ({ tools, name }) => {
    await boot()
    const raw = JSON.stringify({ file_path: 'example.html', content: 'page' })
    reply = writeReply([raw], name)
    const chunks = await collect(ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [], tools }))
    expect(chunks).toContainEqual(expect.objectContaining({ type: 'block-end', block: { type: 'tool-call', id: 'call_write', name, arguments: raw } }))
  })

  it.each([
    ['an unsupported parameter', JSON.stringify({ file_path: 'page', content: 'data', execute: true })],
    ['a missing path', JSON.stringify({ content: 'page' })],
    ['a truncated body', '{"file_path":"page","content":"partial'],
  ])('does not schedule a write for %s', async (_label, raw) => {
    await boot()
    reply = writeReply([raw])
    const chunks = await collect(ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [], tools: [tsRunner] }))
    const end = chunks.find(chunk => chunk.type === 'block-end' && chunk.block.type === 'tool-call')
    expect(end).toMatchObject({ block: { name: 'write' } })
    expect(chunks.filter(chunk => chunk.type === 'tool-call-delta').map(delta => delta.argumentsDelta).join('')).toBe(raw)
  })

  it('sends the session\'s chosen media parameters as a header only for that session and model', async () => {
    await boot()
    const params = new Map<string, Record<string, string | number>>([['s1\nrelay-large', { seconds: 8 }]])
    ctx.provide('mediaController', { paramsOf: (session: string, model: string) => params.get(`${session}\n${model}`) } as never)
    const message = createUserMessage({ content: [{ type: 'text', text: 'go' }], source: { kind: 'model', provider: 'relay', model: 'relay-large' } })
    for (const sessionId of ['s1', 's2']) {
      for await (const chunk of ctx.llm.stream({ provider: 'relay', model: 'relay-large', sessionId: sessionId as never, messages: [message] })) void chunk
    }
    const chats = seen.filter(s => s.url === '/v1/chat/completions')
    expect(chats.map(c => c.mediaParams)).toEqual(['{"seconds":8}', undefined])
  })

  it.each([
    ['渠道 120s 内无有效输出', 'TIMEOUT'],
    ['第三方上游输出停滞: 60s 无新内容', 'TIMEOUT'],
    ['上游空闲超时 (600s 无数据)', 'TIMEOUT'],
    ['第三方接口连接失败: Post "https://upstream.example/v1/chat/completions": EOF', 'TRANSPORT'],
  ])('reports the relay-authored failure %j with the retryable code %s', async (message, code) => {
    await boot()
    reply = [sse[0]!, JSON.stringify({ error: { message, type: 'server_error', code: 'upstream_error' } }), '[DONE]']
    const failures: unknown[] = []
    for await (const chunk of ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'model', provider: 'relay', model: 'relay-large' } })] })) {
      if (chunk.type === 'finish') failures.push(chunk.reason)
    }
    expect(failures).toEqual([{ kind: 'error', failure: { message, code } }])
    expect(ctx.llm.providerRetryPolicy('relay')).toMatchObject({ mode: 'normal', retryableCodes: expect.arrayContaining([code]) as unknown })
  })

  it.each([
    [{}, 'CONTEXT_WINDOW_EXCEEDED'],
    [{ purpose: 'session-title' }, 'CONTEXT_WINDOW_EXCEEDED'],
    [{ purpose: 'compaction' }, 'SESSION_TURN_LIMIT_EXCEEDED'],
  ] as const)('reports the relayed session turn limit for %j as %s', async (options, code) => {
    await boot()
    const message = '第三方接口 HTTP 400: {"error":{"code":"session_turn_limit_exceeded","message":"本会话已达到 100 轮模型调用，请使用 /compact 或 /new。"}}'
    reply = [sse[0]!, JSON.stringify({ error: { message, type: 'server_error', code: 'upstream_error', upstream_status: 400 } }), '[DONE]']
    const failures = []
    for await (const chunk of ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [], ...options })) {
      if (chunk.type === 'finish') failures.push(chunk.reason)
    }
    expect(failures).toEqual([{ kind: 'error', failure: { message, code } }])
  })

  it('leaves an upstream rejection the relay only forwards non-retryable', async () => {
    await boot()
    const message = '第三方接口 HTTP 400: {"error":{"message":"gpt-6.1-sol requires Responses for tool calls; this account only supports Chat Completions","type":"invalid_request_error"}}'
    reply = [sse[0]!, JSON.stringify({ error: { message, type: 'server_error', code: 'upstream_error', upstream_status: 400 } }), '[DONE]']
    const failures: unknown[] = []
    for await (const chunk of ctx.llm.stream({ provider: 'relay', model: 'relay-large', messages: [createUserMessage({ content: [{ type: 'text', text: 'hello' }], source: { kind: 'model', provider: 'relay', model: 'relay-large' } })] })) {
      if (chunk.type === 'finish') failures.push(chunk.reason)
    }
    expect(failures).toEqual([{ kind: 'error', failure: { message, code: 'INVALID_REQUEST' } }])
  })

  it('classifies only failure text the relay authors', () => {
    expect(relayFailureCode('渠道 120s 内无有效输出')).toBe('TIMEOUT')
    expect(relayFailureCode('第三方接口连接失败: dial tcp: lookup upstream.example: no such host')).toBe('TRANSPORT')
    expect(relayFailureCode('上游返回异常: {"message":"content policy violation"}')).toBeUndefined()
    expect(relayFailureCode('boom')).toBeUndefined()
  })

  it('uses trimmed backend labels without billing text and falls back for missing names', () => {
    ctx = new Context()
    expect(displayNameOf({ id: 'model', label: ' GPT-6.2Astra·福利 ', name: 'Old name', ratio: 4 })).toBe('GPT-6.2Astra·福利')
    expect(displayNameOf({ id: 'model', label: ' MODEL ', name: ' Name ' })).toBe('Name')
    expect(displayNameOf({ id: 'model', label: ' ', name: ' Name ' })).toBe('Name')
    expect(displayNameOf({ id: 'model', name: ' MODEL ' })).toBeUndefined()
    expect(displayNameOf({ id: 'model', free: true, ratio: 0 })).toBeUndefined()
  })

  it.each([
    [{ ratio: 4, category_multiplier: 0 }, '×0'],
    [{ ratio: 5, category_multiplier: 1 }, '×1'],
    [{ ratio: 0.07, category_multiplier: 0.0125 }, '×0.0125'],
    [{ ratio: 1.333 }, undefined],
    [{ ratio: 4, free: true, category_multiplier: 1.3 }, 'Free'],
    [{ ratio: 0, free: false }, 'Free'],
    [{ free: false }, undefined],
    [{}, undefined],
  ])('keeps the rate badge separate for %j', async (billing, badge) => {
    await boot([{ id: 'model', name: 'Model name', ...billing }])
    const models = await ctx.llm.listModels('relay')
    expect(models[0]?.name).toBe('Model name')
    expect(models[0]?.badge).toBe(badge)
  })

  it('offers no models and requests nothing while no card key is activated', async () => {
    const { license } = await boot()
    license.token = undefined
    expect(await ctx.llm.listModels('relay')).toEqual([])
    expect(seen).toHaveLength(0)
  })
})
