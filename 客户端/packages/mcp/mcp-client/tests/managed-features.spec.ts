/** Human-operated MCP capabilities exercised against a real HTTP SDK server. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import LocalCredentials from '@deepseek-ai/dsh-credentials-local'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import { expect, it, onTestFinished } from 'vitest'
import { ManagedConnection } from '../src/managed.ts'
import { interactionServer, localIssuer, reviewServer, taskServer } from './local-issuer.ts'

async function setup(make: () => McpServer, legacy = false) {
  const fixture = await localIssuer(make, true, legacy)
  onTestFinished(fixture.close)
  const home = await mkdtemp(join(tmpdir(), 'mcp-capabilities-'))
  onTestFinished(() => rm(home, { force: true, recursive: true }))
  const ctx = new Context()
  await ctx.plugin(LocalCredentials, { dshHome: home, watch: false })
  onTestFinished(() => ctx.fiber.dispose())
  const connection = new ManagedConnection(ctx.credentials)
  onTestFinished(() => connection.dispose())
  const signal = new AbortController().signal
  const input = { endpoint: fixture.endpoint, clientId: '' }
  const { generation } = await connection.connect(input, signal)
  return { fixture, connection, input, signal, generation }
}

it('subscribes to a listed URI and stops updates after explicit unsubscribe', async () => {
  const uri = 'memo://one'
  const { connection, generation, fixture, signal } = await setup(() => {
    const server = new McpServer({ name: 'resources', version: '1' }, { capabilities: { resources: { subscribe: true } } })
    server.registerResource('memo', uri, {}, async () => ({ contents: [{ uri, text: 'one' }] }))
    return server
  })
  const session = connection.session(generation)
  expect(await session.resources(signal)).toEqual([uri])
  await expect(session.subscription('memo://not-listed', true, signal)).rejects.toThrow('unknown-resource')
  await session.subscription(uri, true, signal)
  fixture.notify.resourceUpdated(uri)
  await expect.poll(() => connection.view().subscription?.updates).toBe(1)
  await session.subscription(uri, false, signal)
  fixture.notify.resourceUpdated(uri)
  expect(connection.view().subscription).toBeUndefined()
})

it('answers a form only after human choice and shares only the selected root in SDK input rounds', async () => {
  const { connection, generation, signal } = await setup(interactionServer)
  const session = connection.session(generation)
  expect(connection.view().root).toBeUndefined()
  await session.setRoot(tmpdir())
  const preview = connection.preview(generation, 'confirm', {}, signal)
  await expect.poll(() => connection.view().question?.message).toBe('Include summary?')
  const question = connection.view().question!
  expect(() => session.answer(question.id, 'accept', { foreign: 'true' })).toThrow('invalid-answer')
  session.answer(question.id, 'accept', { yes: 'true' })
  const text = (await preview).text
  expect(text).toContain('"yes":true')
  expect(text).toContain(connection.view().root)
  await session.setRoot(null)
  expect(connection.view().root).toBeUndefined()
  const second = connection.preview(generation, 'confirm', {}, signal)
  void second.catch(() => undefined)
  await expect.poll(() => connection.view().question?.message).toBe('Include summary?')
  await connection.disconnect()
  await expect(second).rejects.toBeDefined()
  expect(connection.view().question).toBeUndefined()
})

it('lists and cancels only server-advertised tasks returned to this local client', async () => {
  const { connection, generation, signal } = await setup(taskServer(), true)
  const session = connection.session(generation)
  await expect(session.cancelTask('outside', signal)).rejects.toThrow('unknown-task')
  expect(await session.tasks(signal)).toEqual([{ id: 'fixture-job', status: 'working' }])
  await session.cancelTask('fixture-job', signal)
  expect(await session.tasks(signal)).toEqual([{ id: 'fixture-job', status: 'cancelled' }])
})

it('redials after an involuntary carrier loss and drops the previous approvals and root', async () => {
  const { connection, generation, fixture, signal } = await setup(reviewServer)
  await connection.session(generation).setRoot(tmpdir())
  const approved = await connection.preview(generation, 'review', { topic: 'first' }, signal)
  fixture.dropPrompt()
  await expect(connection.preview(generation, 'review', { topic: 'second' }, signal)).rejects.toBeDefined()
  await expect.poll(() => connection.view().phase === 'connected' && connection.view().generation > generation).toBe(true)
  expect(connection.view().root).toBeUndefined()
  expect(() => connection.takePreview(generation, approved.id)).toThrow('stale-generation')
  expect((await connection.prompts(connection.view().generation, signal))[0]?.name).toBe('review')
})

it('lists and validates template arguments and admits only the exact confirmed text from the current list and generation', async () => {
  let visible = true
  const { connection, signal, generation, fixture, input } = await setup(() => {
    const server = new McpServer({ name: 'templates', version: '1' }, { capabilities: { prompts: { listChanged: true } } })
    if (!visible) server.server.setRequestHandler('prompts/list', async () => ({ prompts: [] }))
    if (visible) server.registerPrompt('review', { argsSchema: { title: z.string() } }, ({ title }) => ({
      messages: [{ role: 'assistant', content: { type: 'text', text: 'Review ' + title } }],
    }))
    return server
  })
  expect(await connection.prompts(generation, signal)).toEqual([{ name: 'review', arguments: [{ name: 'title', required: true }] }])
  await expect(connection.preview(generation, 'review', {}, signal)).rejects.toThrow('invalid-arguments')
  await expect(connection.preview(generation, 'review', { title: 'A', extra: 'B' }, signal)).rejects.toThrow('invalid-arguments')
  const first = await connection.preview(generation, 'review', { title: 'A' }, signal)
  expect(first.text).toContain('[assistant]\nReview A')
  expect(connection.takePreview(generation, first.id)).toBe(first.text)
  expect(() => connection.takePreview(generation, first.id)).toThrow('stale-preview')
  const second = await connection.preview(generation, 'review', { title: 'B' }, signal)
  visible = false
  fixture.notify.promptsChanged()
  await expect.poll(() => connection.view().promptRevision).toBeGreaterThan(0)
  expect(() => connection.takePreview(generation, second.id)).toThrow('stale-preview')
  expect(await connection.prompts(generation, signal)).toEqual([])
  await connection.disconnect()
  await connection.connect(input, signal)
  await expect(connection.prompts(generation, signal)).rejects.toThrow('stale-generation')
})
