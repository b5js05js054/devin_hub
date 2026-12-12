/** Real Loader composition grants metadata tools without mounting an Agent loop or Session controller. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import SessionStore, { SESSION_FORMAT_VERSION, SessionId } from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Projections from '@deepseek-ai/dsh-session-projection'
import Query from '@deepseek-ai/dsh-session-query-sqlite'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Tools from '@deepseek-ai/dsh-tools'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as plugin from '../src/index.ts'

it('loads read-only discovery through cordis.yml and lists indexed cold members without opening logs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-discovery-loader-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, sessions: SessionStore, projections: Projections, query: Query,
    storage: Storage, json: StorageJson, domain: StorageDomain, jsonl: Jsonl, workspace: WorkspaceRegistry,
    prompt: SystemPrompt, tools: Tools, list: plugin })
  const rows = [
    { name: 'cordis:sessions' }, { name: 'cordis:projections' }, { name: 'cordis:prompt' }, { name: 'cordis:tools' },
    { name: 'cordis:storage' }, { name: 'cordis:json', config: { root: join(root, 'storage') } },
    { name: 'cordis:domain', config: { backend: 'json' } },
    { name: 'cordis:jsonl', config: { root: join(root, 'sessions'), compression: 'none' } },
    { name: 'cordis:workspace' }, { name: 'cordis:query', config: { path: ':memory:', openAt: 'never' } },
    { name: 'cordis:list' },
  ]
  const config = join(root, 'cordis.yml')
  await writeFile(config, rows.map(row => `- ${JSON.stringify(row)}`).join('\n') + '\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect('default' in plugin).toBe(false)
  expect(ctx.loader.unwrapExports(plugin)).toBe(plugin)
  const workspace = await ctx.workspaceRegistry.create(root, 'Loader workspace')
  const id = SessionId('cold-discovery')
  await using stored = await ctx.sessionPersistence.create({
    version: SESSION_FORMAT_VERSION, id, createdAt: 1000, isSeeded: false, cwd: root,
  })
  await stored.flush()
  await stored.close()
  await workspace.attachSession(id)
  const open = vi.spyOn(ctx.sessionPersistence, 'open').mockRejectedValue(new Error('listing must not open cold logs'))
  const list = vi.spyOn(ctx.sessionPersistence, 'list')
  const call = (name: string, args: unknown = {}) => ctx.tools.execute({ name, arguments: args, callId: ToolCallId(`loader-${name}`), signal: new AbortController().signal })
  expect(await call('list_workspace')).toMatchObject({ isError: false, value: [{ workspace_id: workspace.id, title: 'Loader workspace' }] })
  expect(await call('list_session', { workspace_id: workspace.id })).toMatchObject({ isError: false, value: [{
    session_id: id, title: null, created_at: '1970-01-01T00:00:01.000Z', updated_at: '1970-01-01T00:00:01.000Z',
  }] })
  expect(open).not.toHaveBeenCalled()
  expect(list).not.toHaveBeenCalled()
  expect(ctx.get('agents')).toBeUndefined()
  expect(ctx.sessions.get(id)).toBeUndefined()
})
