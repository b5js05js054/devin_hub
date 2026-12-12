/** Test-only cordis.yml composition: actual Gateway, Session persistence and Agent executor. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import AgentDefaultModel from '@deepseek-ai/dsh-agent-default-model'
import SessionController from '@deepseek-ai/dsh-api-session-controller'
import RemoteAccess from '@deepseek-ai/dsh-api-remote-access'
import AttachmentLocal from '@deepseek-ai/dsh-attachment-local'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import FileUploads from '@deepseek-ai/dsh-client-file-upload'
import Commands from '@deepseek-ai/dsh-commands'
import CredentialsLocal from '@deepseek-ai/dsh-credentials-local'
import FsLocal from '@deepseek-ai/dsh-fs-local'
import LlmRuntime from '@deepseek-ai/dsh-llm'
import SessionStore from '@deepseek-ai/dsh-session'
import * as Jsonl from '@deepseek-ai/dsh-session-persistence-jsonl'
import Projections from '@deepseek-ai/dsh-session-projection'
import SessionQuery from '@deepseek-ai/dsh-session-query-sqlite'
import Storage from '@deepseek-ai/dsh-storage'
import * as StorageDomain from '@deepseek-ai/dsh-storage-domain'
import * as StorageJson from '@deepseek-ai/dsh-storage-json'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import Typert from '@deepseek-ai/dsh-typert-registry'
import Tools from '@deepseek-ai/dsh-tools'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import WorkspaceRegistry from '@deepseek-ai/dsh-workspace'
import { expect, onTestFinished } from 'vitest'
import plugin from '../src/index.ts'
import Gateway from '@deepseek-ai/dsh-api-gateway'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import * as ToolFs from '@deepseek-ai/dsh-tool-fs'
import Worlds from '@deepseek-ai/dsh-execution-world'

export async function composition(disabled = false) {
  const root = await mkdtemp(join(tmpdir(), 'dsh-liveshare-loader-'))
  const model = new Model()
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  Object.assign(ctx.loader.builtins, { include: Include, llm: LlmRuntime, sessions: SessionStore, projections: Projections,
    prompt: SystemPrompt, tools: Tools, worlds: Worlds, agents: AgentRegistry, loop: AgentLoop,
    model: AgentDefaultModel, controller: SessionController, access: RemoteAccess, attachments: AttachmentLocal,
    connection: Connection, uploads: FileUploads, commands: Commands, credentials: CredentialsLocal, fs: FsLocal,
    jsonl: Jsonl, query: SessionQuery, storage: Storage, domain: StorageDomain, json: StorageJson, typert: Typert,
    cwd: WorkingDirectory, workspace: WorkspaceRegistry, liveshare: plugin, gateway: Gateway, toolFs: ToolFs, fixtureModel: { name: 'fixture-model', inject: ['llm'], apply(child: Context) { child.llm.registerAdapter(['viewer', 'owner'], model) } } })
  const rows: Array<{ id?: string; name: string; config?: object; disabled?: boolean }> = [
    { name: 'cordis:llm' }, { name: 'cordis:sessions' }, { name: 'cordis:projections' }, { name: 'cordis:prompt' },
    { name: 'cordis:tools', config: { mode: 'native' } }, { name: 'cordis:agents' }, { name: 'cordis:fs' }, { name: 'cordis:cwd', config: { defaultDirectory: root } }, { name: 'cordis:worlds' },
    { name: 'cordis:storage' }, { name: 'cordis:json', config: { root: join(root, 'storage') } },
    { name: 'cordis:domain', config: { backend: 'json' } },
    { name: 'cordis:jsonl', config: { root: join(root, 'sessions'), compression: 'none' } },
    { name: 'cordis:workspace' }, { name: 'cordis:typert' }, { name: 'cordis:query', config: { path: ':memory:', openAt: 'never' } },
    { name: 'cordis:credentials', config: { dshHome: join(root, 'home'), watch: false } },
    { name: 'cordis:connection' }, { name: 'cordis:attachments', config: { dshHome: join(root, 'home') } },
    { name: 'cordis:commands' }, { name: 'cordis:uploads' }, { name: 'cordis:access' }, { name: 'cordis:toolFs', config: { read: false, readImage: false, edit: false } },
    { name: 'cordis:model', config: { provider: 'owner', model: 'private' } }, { name: 'cordis:fixtureModel' }, { name: 'cordis:gateway' },
    { name: 'cordis:loop', config: { agents: [] } }, { name: 'cordis:controller' },
    { id: 'liveshare', name: 'cordis:liveshare', disabled, config: { enabled: true, viewerProvider: 'viewer', viewerModel: 'public', maxFrameBytes: 65536, maxStreamsPerReader: 8 } },
  ]
  const config = join(root, 'cordis.yml')
  await writeFile(config, rows.map(row => `- ${JSON.stringify(row)}`).join('\n') + '\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(row => row.fiber === undefined && row.options.disabled !== true)
    .map(row => row.options.name)).toEqual([])
  return { ctx, root, model }
}

/** Only the external inference adapter is scripted; model routes are still chosen by the real loop. */
class Model extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'Local loopback answer' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'Local loopback answer' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}
