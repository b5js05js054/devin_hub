/** The published registry plugins are mounted by Loader, not hand-built plugin calls. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import PtcRuntime, { type PtcRunRequest, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

class ProgramRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: process.cwd(), timeoutMs: 5000 } }
  async run(request: PtcRunSpec) { return { logs: [], value: await request.bindings[0]!.functions.label!({}) } }
}

it.each(['native', 'ptc'])('loads the independent %s registry plugin and keeps actual nested facade definitions', async mode => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-registry-loader-'))
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) })
  ctx.baseUrl = pathToFileURL(root).href + '/'
  await ctx.plugin(Loader)
  const registry = mode === 'native' ? await import('@deepseek-ai/dsh-tool-registry-native') : await import('@deepseek-ai/dsh-tool-registry-ptc')
  expect('default' in registry).toBe(false)
  expect(ctx.loader.unwrapExports(registry)).toBe(registry)
  Object.assign(ctx.loader.builtins, { include: Include, prompt: SystemPrompt, tools: ToolRuntime, runtime: ProgramRuntime, registry })
  const rows = [{ name: 'cordis:prompt' }, { name: 'cordis:tools' }, { name: 'cordis:runtime' }, { name: 'cordis:registry' }]
  const config = join(root, 'cordis.yml')
  await writeFile(config, rows.map(row => `- ${JSON.stringify(row)}`).join('\n') + '\n')
  await ctx.loader.create({ name: 'cordis:include', config: { path: pathToFileURL(config).href } })
  await ctx.loader.await()
  expect([...ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined).map(entry => entry.options.name)).toEqual([])
  ctx.tools.register({ name: 'label', description: 'Read sample label', parameters: { type: 'object' },
    output: { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] },
    execute: () => Promise.resolve('violet'),
  })
  expect(ctx.tools.get('label')?.name).toBe('label')
  expect(ctx.tools.schemas().some(schema => schema.name === 'label')).toBe(true)
  const assembly = await ctx.systemPrompt.assemble()
  expect(assembly.tools.map(schema => schema.name)).toEqual(mode === 'native' ? ['label'] : ['run_code'])
  const result = await ctx.tools.execute({ name: mode === 'native' ? 'label' : 'run_code', arguments: mode === 'native' ? {} : { code: 'return await tools.label({})', description: 'Read registered sample label' }, callId: ToolCallId('loader'), signal: new AbortController().signal })
  expect(result.isError, JSON.stringify(result)).toBe(false)
  expect(result.value).toEqual(mode === 'native' ? 'violet' : { logs: [], result: 'violet' })
}, 30000)
