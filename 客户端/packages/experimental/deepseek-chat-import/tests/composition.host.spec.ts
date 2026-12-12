/** A real cordis.yml composes import, persistence, Workspace and Schedule; only the model is scripted. */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { afterEach, expect, it, vi } from 'vitest'
import { zipSync, strToU8 } from 'fflate'
import { mountRootInclude } from '@deepseek-ai/dsh-app-boot'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import * as Storage from '@deepseek-ai/dsh-storage'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as Workspace from '@deepseek-ai/dsh-workspace'
import * as Schedule from '@deepseek-ai/dsh-schedule'
import { HostConnectionService } from '@deepseek-ai/dsh-client-connection'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { MockAdapter, textResponse } from '../../../core/agent-loop/tests/mock-adapter.ts'
import { createSessionTestController } from '../../../api/session-controller/tests/test-remote.ts'
import * as Import from '../src/index.ts'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of cleanups.splice(0).reverse()) await close() })
declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { 'import-guest': { readonly kind: 'import-guest' } }
}
it('imports owner ZIP through the registered route, survives unload, and continues through the production loop', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-import-loader-'))
  cleanups.push(() => rm(root, { recursive: true, force: true }))
  const cwd = join(root, 'project'); await mkdir(cwd)
  const ctx = new Context(); cleanups.push(() => ctx.fiber.dispose())
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(Jsonl, { root: join(root, 'sessions'), compression: 'none' })
  await mountAgentLoopTestHarness(ctx)
  const adapter = new MockAdapter([textResponse('Continued imported history')])
  ctx.llm.registerAdapter(['mock'], adapter)
  createSessionTestController(ctx, { cwd, defaultModelSelection: () => ({ provider: 'mock', model: 'mock' }) })
  await ctx.plugin((pluginCtx) => {
    new HostConnectionService(pluginCtx, [], {} as ConstructorParameters<typeof HostConnectionService>[2])
  })
  const configPath = join(root, 'cordis.yml')
  await writeFile(configPath, [
    "- name: '@deepseek-ai/dsh-storage'",
    "- name: '@deepseek-ai/dsh-storage-json'", '  config:', '    root: ' + JSON.stringify(join(root, 'storage')),
    "- name: '@deepseek-ai/dsh-storage-domain'", '  config:', '    backend: json',
    "- name: '@deepseek-ai/dsh-workspace'",
    "- name: '@deepseek-ai/dsh-schedule'",
    "- name: '@deepseek-ai/dsh-deepseek-chat-import'",
  ].join('\n'))
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const modules = new Map<string, object>([
    ['@deepseek-ai/dsh-storage', Storage], ['@deepseek-ai/dsh-storage-json', StorageJson],
    ['@deepseek-ai/dsh-storage-domain', StorageDomain], ['@deepseek-ai/dsh-workspace', Workspace],
    ['@deepseek-ai/dsh-schedule', Schedule], ['@deepseek-ai/dsh-deepseek-chat-import', Import],
  ])
  ctx.loader.internal = { import: async (name: string) => {
    const module = modules.get(name)
    if (module === undefined) throw new Error(name)
    return module
  } } as never
  await mountRootInclude(ctx, configPath); await ctx.loader.await()
  const workspace = await ctx.workspaceRegistry.create(cwd)
  const file = { id: 'chat', title: 'Imported title', inserted_at: '2026-01-01T00:00:00Z', messages: [
    { id: 1, parent_id: null, role: 'USER', status: 'FINISHED', inserted_at: '2026-01-01T00:00:00Z', fragments: [{ type: 'REQUEST', content: 'Original question' }] },
    { id: 2, parent_id: 1, role: 'ASSISTANT', status: 'FINISHED', inserted_at: '2026-01-01T00:00:01Z', fragments: [{ type: 'RESPONSE', content: 'Original answer' }] },
  ] }
  const archive = zipSync({ 'manifest.json': strToU8('{"export_format_version":3}'),
    'chat_session_index.json': strToU8(JSON.stringify([{ id: 'chat', inserted_at: file.inserted_at, updated_at: file.inserted_at }])),
    'chat_sessions/chat.json': strToU8(JSON.stringify(file)) })
  const connection = ctx.connection as HostConnectionService
  const shared = connection.createSharedFetchHandler('/api')
  const url = 'http://host/api/deepseek-chat-import/archive?workspaceId=' + workspace.id
  const request = () => new Request(url, { method: 'POST', headers: { 'content-type': 'application/octet-stream' }, body: archive })
  const guest = connection.createPeer({ principal: { kind: 'import-guest' } })
  expect((await shared.fetch(request(), guest)).status).toBe(403)
  expect(await ctx.sessionPersistence.list()).toEqual([])
  const response = await shared.fetch(request(), connection.browserPeer)
  const lines = (await response.text()).trim().split('\n').map((line): unknown => JSON.parse(line))
  expect(lines.at(-1)).toMatchObject({ type: 'outcome', outcome: { ok: true } })
  const imported = (await ctx.sessionPersistence.list())[0]!
  expect(imported.header.createdAt).toBe(Date.parse(file.inserted_at))
  expect(workspace.sessionIds).toContain(imported.header.id)
  expect(adapter.requests).toHaveLength(0)
  const task = await ctx.schedule.createManual({ title: 'Later', prompt: 'Check', after_seconds: 3600,
    target: { kind: 'session', sessionId: imported.header.id } })
  expect(task.target).toEqual({ kind: 'session', sessionId: imported.header.id })
  const importerEntry = [...ctx.loader.entries()].find(entry => entry.options.name === '@deepseek-ai/dsh-deepseek-chat-import')
  if (importerEntry?.fiber === undefined) throw new Error('Importer entry did not activate')
  await importerEntry.fiber.dispose()
  expect((await shared.fetch(request(), connection.browserPeer)).status).toBe(404)
  expect(await ctx.sessionPersistence.stat(imported.header.id)).toBeDefined()
  const resolved = await ctx.sessionController.resolveAgent(imported.header.id)
  if ('error' in resolved) throw resolved.error
  resolved.agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: 'Continue' }] }))
  await vi.waitFor(() => { expect(adapter.requests).toHaveLength(1) }, { timeout: 10_000 })
  await resolved.agent.whenIdle()
  expect(JSON.stringify(adapter.requests[0]!.messages)).toContain('Original answer')
  expect(resolved.agent.session.deriveMessages().some(message => JSON.stringify(message).includes('Continued imported history'))).toBe(true)
}, 30_000)
