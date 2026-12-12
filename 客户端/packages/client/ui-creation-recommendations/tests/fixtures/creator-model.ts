/** External model fixture; the child runtime, SDK wire, and Creator manager remain real. */
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { z } from 'zod'

class CreatorModel extends LlmAdapter {
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const task = options.messages.flatMap(message => message.role === 'user' ? message.content : [])
      .find(block => block.type === 'text' && block.text.startsWith('{'))
    if (task?.type !== 'text') throw new Error('Creator task is missing')
    const output = z.object({ directory: z.string(), packageName: z.string() }).parse(JSON.parse(task.text))
    await mkdir(join(output.directory, 'lib'), { recursive: true })
    await writeFile(join(output.directory, 'package.json'), JSON.stringify({ name: output.packageName, version: '1.0.0',
      type: 'module', exports: { '.': './lib/index.js' }, dsh: { bundle: { patch: './cordis.patch.yml' } },
    }))
    await writeFile(join(output.directory, 'lib/index.js'), 'export function apply() {}')
    await writeFile(join(output.directory, 'cordis.patch.yml'), JSON.stringify([{ insert: [
      { id: output.packageName + ':page', name: output.packageName },
    ] }]))
    const record = process.env.DSH_TEST_CREATOR_RUNS
    if (record !== undefined) await appendFile(record, output.packageName + '\n')
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: 'The generated plugin is ready for validation.' }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: 'The generated plugin is ready for validation.' } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export const inject = ['llm']
export function apply(ctx: Context): void { ctx.llm.registerAdapter(['creator-fixture'], new CreatorModel()) }
