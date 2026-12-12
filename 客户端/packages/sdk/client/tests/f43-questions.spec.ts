import { fileURLToPath } from 'node:url'
import { expect, it, onTestFinished } from 'vitest'
import { createProcessHarnessClient } from '../src/client.ts'
import { createProcessDeepSeekHarness } from '../src/api.ts'

it('advertises native questions and services callbacks while an outbound request waits', async () => {
  const client = createProcessHarnessClient({
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/f43-questions.mjs', import.meta.url))],
    environment: () => ({ ...process.env }), description: 'question fixture', initializeTimeoutMs: 5000, requestTimeoutMs: 5000,
  })
  onTestFinished(() => client.close())
  const seen: string[] = []
  Object.assign(client.options, { onUserQuestion: async (request: { sessionId: string }, { signal }: { signal: AbortSignal }) => {
    seen.push(request.sessionId)
    expect(signal.aborted).toBe(false)
    return { answers: [{ id: 'format', selected: ['CSV'] }] }
  } })
  const init = await client.initialize({ cwd: process.cwd(), provider: 'mock', model: 'mock' })
  expect(JSON.parse(init.serverInfo.version)).toEqual({ userQuestions: true })
  expect(await client.request('test/question')).toEqual({ answer: { answers: [{ id: 'format', selected: ['CSV'] }] }, error: null })
  expect(seen).toEqual(['main'])
})

it('preserves an explicit resume permission override on the wire', async () => {
  const harness = createProcessDeepSeekHarness({
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/f43-questions.mjs', import.meta.url))],
    environment: () => ({ ...process.env }), description: 'resume fixture', initializeTimeoutMs: 5000, requestTimeoutMs: 5000,
  })
  onTestFinished(() => harness.close())
  expect((await harness.resumeSession('saved', { permissionMode: 'workspace-write' })).id).toBe('saved')
  expect(await harness.client.request('test/resume')).toEqual({ sessionId: 'saved', permissionMode: 'workspace-write' })
})

it('forwards runtime stderr before a pending initialize times out', async () => {
  const line = Promise.withResolvers<string>()
  const client = createProcessHarnessClient({
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/f43-questions.mjs', import.meta.url))],
    environment: () => ({ ...process.env, F43_HANG_INITIALIZE: '1' }), description: 'stderr fixture',
    initializeTimeoutMs: 1000, shutdownTimeoutMs: 1000,
  })
  onTestFinished(() => client.close())
  Object.assign(client.options, { onStderr: (text: string) => { line.resolve(text) } })
  await client.request('test/ready')
  const initializing = client.initialize({ cwd: process.cwd(), provider: 'mock', model: 'mock' }).catch((error: unknown) => error)
  const observed = await Promise.race([line.promise, initializing.then(() => 'initialize ended without forwarding stderr')])
  expect(observed).toContain('initializing runtime')
  expect(await initializing).toHaveProperty('name', 'RequestTimeoutError')
})

it('aborts a host question without accepting its late answer', async () => {
  const client = createProcessHarnessClient({
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/f43-questions.mjs', import.meta.url))],
    environment: () => ({ ...process.env }), description: 'question cancellation fixture',
    initializeTimeoutMs: 5000, requestTimeoutMs: 5000,
  })
  onTestFinished(() => client.close())
  const entered = Promise.withResolvers<undefined>()
  let aborted = false
  client.options.onUserQuestion = async (_request, { signal }) => {
    entered.resolve(undefined)
    await new Promise<undefined>((resolve) => {
      signal.addEventListener('abort', () => { aborted = true; resolve(undefined) }, { once: true })
    })
    return { answers: [{ id: 'format', selected: ['approve'] }] }
  }
  await client.initialize({ cwd: process.cwd(), provider: 'mock', model: 'mock' })
  const pending = client.request('test/question', { requestId: 'cancel-me' })
  await entered.promise
  await client.request('test/cancel', { requestId: 'cancel-me', sessionId: 'main' })
  expect(await pending).toMatchObject({ answer: null, error: { code: -32603 } })
  expect(aborted).toBe(true)
})

it('sends callback failures as RPC errors and preserves explicit dismissal', async () => {
  const client = createProcessHarnessClient({
    command: process.execPath, args: [fileURLToPath(new URL('./fixtures/f43-questions.mjs', import.meta.url))],
    environment: () => ({ ...process.env }), description: 'question failure fixture',
    initializeTimeoutMs: 5000, requestTimeoutMs: 5000,
  })
  onTestFinished(() => client.close())
  client.options.onUserQuestion = async () => { throw new Error('host UI unavailable') }
  await client.initialize({ cwd: process.cwd(), provider: 'mock', model: 'mock' })
  expect(await client.request('test/question')).toMatchObject({ answer: null, error: { code: -32603, message: 'host UI unavailable' } })
  client.options.onUserQuestion = async () => ({ cancelled: true })
  expect(await client.request('test/question')).toEqual({ answer: { cancelled: true }, error: null })
})
