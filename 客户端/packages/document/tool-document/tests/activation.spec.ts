/** Real Loader composition drives the current Session API and next-step document-tool activation. */
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry from '@deepseek-ai/dsh-agent'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import WorkingDirectory from '@deepseek-ai/dsh-working-directory'
import LlmRuntime, { createUserMessage, LlmAdapter, ToolCallId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SessionProjections from '@deepseek-ai/dsh-session-projection'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as ToolSkill from '@deepseek-ai/dsh-tool-skill'
import * as SkillOffice from '@deepseek-ai/dsh-skill-office'
import OfficeKit from '@deepseek-ai/dsh-office-kit'
import { expect, it, vi } from 'vitest'
import { PtcRuntime, type PtcRunRequest, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'

vi.mock('@deepseek-ai/libreoffice-kit', () => ({
  createConverter: async () => ({
    backend: 'native',
    async convert({ outputPath }: { outputPath: string }) {
      await writeFile(outputPath, '%PDF-1.7\nconverted\n%%EOF\n')
      return { backend: 'native', missingFonts: [] }
    },
    dispose: async () => undefined,
  }),
}))

function response(name?: string, args: object = {}): StreamChunk[] {
  const block = name === undefined ? { type: 'text' as const, text: 'Done' }
    : { type: 'tool-call' as const, id: ToolCallId('call'), name, arguments: JSON.stringify(args) }
  return [
    { type: 'block-start', index: 0, blockType: block.type },
    ...block.type === 'tool-call' ? [{ type: 'tool-call-delta' as const, index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }]
      : [{ type: 'text-delta' as const, index: 0, text: block.text }],
    { type: 'block-end', index: 0, block },
    { type: 'finish', reason: { kind: name === undefined ? 'stop' : 'tool-calls' } },
  ]
}

class Adapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  constructor(private readonly script: StreamChunk[][]) { super() }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    yield* this.script.shift() ?? response()
  }
}

class Program extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: request.cwd ?? process.cwd(), timeoutMs: 120_000 } }
  async run(request: PtcRunSpec) {
    const parsed = JSON.parse(request.program) as { name: string; args: object }
    return { logs: [], value: await request.bindings[0]!.functions[parsed.name]!(parsed.args) }
  }
}

it.each(['native', 'ptc'] as const)('activates tools only for the calling Agent after skill success and converts without replacing input in %s', async (mode) => {
  const toolDocument = await import('../src/index.ts').catch(() => undefined)
  expect(toolDocument, 'document tools must be loadable by Loader').toBeDefined()
  if (toolDocument === undefined) return
  const root = await mkdtemp(join(tmpdir(), 'dsh-office-loader-'))
  const ctx = new Context()
  try {
    const input = join(root, 'source.docx')
    await writeFile(input, 'original document')
    const modules = new Map<string, unknown>([
      ['llm', LlmRuntime], ['sessions', SessionStore], ['projections', SessionProjections],
      ['prompt', SystemPrompt], ['tools', ToolRuntime], ['agents', AgentRegistry], ['loop', AgentLoop],
      ['fs', LocalFileSystem], ['cwd', WorkingDirectory], ['skills', SkillRegistry],
      ['tool-skill', ToolSkill], ['skill-office', SkillOffice], ['office-kit', OfficeKit], ['tool-document', toolDocument], ['runtime', Program],
    ])
    const config = join(root, 'cordis.yml')
    await writeFile(config, [
      '- name: llm', '- name: sessions', '- name: projections', '- name: prompt', '- name: runtime', '- name: tools',
      '  config:', `    mode: ${mode}`,
      '- name: agents', '- name: fs', '- name: cwd', '- name: skills', '- name: tool-skill', '- name: skill-office',
      '- name: office-kit', '  config:', `    outputDirectory: ${JSON.stringify(join(root, 'outputs'))}`,
      '- name: tool-document', '- name: loop', '  config:', '    agents: []', '',
    ].join('\n'))
    ctx.baseUrl = pathToFileURL(root).href + '/'
    await ctx.plugin(Loader)
    ctx.loader.builtins.include = Include
    ctx.loader.internal = {
      version: 'v2', loadCache: new Map(),
      register() { throw new Error('unexpected register') },
      getOrCreateModuleJob() { throw new Error('unexpected module job') },
      resolveSync() { throw new Error('unexpected resolution') },
      load() { throw new Error('unexpected load') },
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`Unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
    }
    await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
    await ctx.loader.await()
    const call = (name: string, args: object) => mode === 'native' ? response(name, args)
      : response('run_code', { code: JSON.stringify({ name, args }), description: 'Process Office document' })
    const adapter = new Adapter([call('skill', { name: 'office' }), call('document_convert', { input, format: 'pdf' }), response()])
    ctx.llm.registerAdapter(['fixture'], adapter)
    const { agent } = await ctx.agents.create({ sessionId: SessionId('office-loader'),
      agentOptions: { provider: 'fixture', model: 'model' }, meta: { cwd: root } })
    const { agent: other } = await ctx.agents.create({ sessionId: SessionId('other'),
      agentOptions: { provider: 'fixture', model: 'model' }, meta: { cwd: root } })
    agent.followup(createUserMessage({ content: [{ type: 'text', text: 'Convert the document' }], source: { kind: 'user' } }))
    await agent.whenIdle()
    expect(adapter.requests).toHaveLength(3)
    expect(adapter.requests[0]!.tools?.map(tool => tool.name)).not.toContain('document_convert')
    if (mode === 'native') {
      expect(adapter.requests[1]!.tools?.map(tool => tool.name)).toEqual(expect.arrayContaining(['document_render', 'document_convert', 'document_recalculate']))
    } else {
      expect(JSON.stringify(adapter.requests[0])).not.toContain('document_convert: {')
      expect(JSON.stringify(adapter.requests[1])).toContain('document_convert')
    }
    expect(ctx.tools.get('document_convert', other)).toBeUndefined()
    const events = agent.session.snapshotEvents()
    const result = events.filter(event => event.type === 'tool/result').at(-1)
    expect(result?.data).toMatchObject({ message: { isError: false } })
    if (mode === 'native') expect(JSON.stringify(adapter.requests[2])).toContain('Copy this temporary file')
    else expect(JSON.stringify(adapter.requests[2])).toContain('source.pdf')
    expect(await readFile(input, 'utf8')).toBe('original document')
    const dispatch = events.filter(event => event.type === 'tool/ptc-dispatch' && event.data.name === 'document_convert').at(-1)
    const meta = mode === 'native' ? result?.data.meta : dispatch?.type === 'tool/ptc-dispatch' ? dispatch.data.meta : undefined
    expect(meta).toMatchObject({ path: input, file: expect.stringContaining('outputs') })
    if (typeof meta === 'object' && meta !== null && 'file' in meta && typeof meta.file === 'string') {
      expect(await readFile(meta.file, 'utf8')).toBe('%PDF-1.7\nconverted\n%%EOF\n')
    }
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})
