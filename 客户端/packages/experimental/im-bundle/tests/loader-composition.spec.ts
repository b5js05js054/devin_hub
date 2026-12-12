/** The optional bundle must boot real IM services from YAML and withdraw them without connecting any platform account. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, it } from 'vitest'
import { dump, load } from 'js-yaml'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include, { type PatchOptions } from '@deepseek-ai/cordis-plugin-include'
import Http from '@deepseek-ai/cordis-plugin-http'
import { Satori } from '@deepseek-ai/cordis-plugin-im-core'
import * as Markdown from '@deepseek-ai/cordis-plugin-im-markdown'
import Agents from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import Sessions from '@deepseek-ai/dsh-session'
import Projections from '@deepseek-ai/dsh-session-projection'
import * as Persistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import Llm from '@deepseek-ai/dsh-llm'
import Tools from '@deepseek-ai/dsh-tools'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Storage from '@deepseek-ai/dsh-storage'
import * as JsonStorage from '@deepseek-ai/dsh-storage-json'
import * as Domains from '@deepseek-ai/dsh-storage-domain'
import Attachments from '@deepseek-ai/dsh-attachment-local'
import FileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import Commands from '@deepseek-ai/dsh-commands'
import Credentials from '@deepseek-ai/dsh-credentials-local'
import Im from '@deepseek-ai/dsh-im'
import Connector from '@deepseek-ai/dsh-im-connector'
import * as Lark from '@deepseek-ai/dsh-im-connector-lark'
import * as Qq from '@deepseek-ai/dsh-im-connector-qq'
import * as SessionCommands from '@deepseek-ai/dsh-im-session-commands'
import Controller from '@deepseek-ai/dsh-client-ui-im-connector'

it('keeps IM absent until explicitly patched, then exposes eight tools, two platforms and a secret-free Bots Remote', async () => {
  const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8').catch((error: unknown) => {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined
    throw error
  })
  expect(patch, 'The optional IM bundle must supply its real composition patch').toBeTypeOf('string')
  if (patch === undefined) throw new Error('The optional IM composition patch is absent')
  const root = await mkdtemp(join(tmpdir(), 'dsh-im-bundle-'))
  const ctx = new Context()
  try {
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['agents', Agents], ['loop', AgentLoop], ['sessions', Sessions], ['projections', Projections],
      ['persistence', Persistence], ['llm', Llm], ['tools', Tools], ['prompt', SystemPrompt],
      ['storage', Storage], ['json', JsonStorage], ['domains', Domains], ['attachments', Attachments],
      ['fs', FileSystem], ['cwd', WorkingDirectory], ['commands', Commands], ['credentials', Credentials],
      ['@deepseek-ai/cordis-plugin-http', Http], ['@deepseek-ai/cordis-plugin-im-core', Satori],
      ['@deepseek-ai/cordis-plugin-im-markdown', Markdown], ['@deepseek-ai/dsh-im', Im],
      ['@deepseek-ai/dsh-im-connector', Connector], ['@deepseek-ai/dsh-im-connector-lark', Lark],
      ['@deepseek-ai/dsh-im-connector-qq', Qq], ['@deepseek-ai/dsh-im-session-commands', SessionCommands],
      ['@deepseek-ai/dsh-client-ui-im-connector', Controller],
    ])
    Object.defineProperty(ctx.loader, 'internal', { configurable: true, value: { version: 'v2',
      async import(name: string) {
        if (!modules.has(name)) throw new Error('Unexpected test plugin ' + name)
        return modules.get(name)
      },
    } })
    const base = join(root, 'cordis.yml')
    await writeFile(base, dump([
      { name: 'llm' }, { name: 'sessions' }, { name: 'projections' }, { name: 'prompt' },
      { name: 'tools', config: { mode: 'native' } }, { name: 'agents' }, { name: 'loop', config: { agents: [] } },
      { name: 'persistence', config: { root: join(root, 'sessions'), compression: 'none' } },
      { name: 'storage' }, { name: 'json', config: { root: join(root, 'domains') } },
      { name: 'domains', config: { backend: 'json' } }, { name: 'attachments', config: { dshHome: root } },
      { name: 'fs', config: { cwd: root } }, { name: 'cwd', config: { defaultDirectory: root } },
      { name: 'commands' }, { name: 'credentials', config: { path: join(root, 'credentials.yml'), watch: false } },
    ]))
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(base).href } })
    await ctx.loader.await()
    expect(ctx.get('im')).toBeUndefined()
    expect(ctx.get('imConnector')).toBeUndefined()
    const overlay = join(root, 'optional.yml')
    await writeFile(overlay, '[]\n')
    const entry = await ctx.loader.create({ name: 'cordis:include', config: {
      path: pathToFileURL(overlay).href, patches: load(patch) as PatchOptions[],
    } })
    await ctx.loader.await()
    await expect.poll(() => ctx.tools.getAll().filter(tool => tool.name.startsWith('im_')).length).toBe(8)
    expect(ctx.imConnector.platforms().sort()).toEqual(['lark', 'qq'])
    expect(ctx.imConnector.list()).toEqual([])
    expect(ctx.bots).toHaveLength(0)
    const controller = new AbortController()
    const stream = ctx.imConnectorController.watch(controller.signal)[Symbol.asyncIterator]()
    expect(await stream.next()).toMatchObject({ done: false, value: { bots: [], platforms: ['lark', 'qq'] } })
    controller.abort()
    await stream.return?.()
    await ctx.loader.resolve(entry).fiber?.dispose()
    expect(ctx.get('im')).toBeUndefined()
    expect(ctx.get('imConnectorController')).toBeUndefined()
    expect(ctx.tools.getAll().filter(tool => tool.name.startsWith('im_'))).toEqual([])
  } finally {
    await ctx.fiber.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
