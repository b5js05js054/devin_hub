/** Test profile kernel: only the model and unexecuted shell are external fixtures. */
import type { Context } from '@deepseek-ai/cordis'
import AgentLoop from '@deepseek-ai/dsh-agent-loop'
import { mountAgentLoopTestDependencies } from '@deepseek-ai/dsh-agent-loop-testkit'
import Commands, { CommandDefinitionId } from '@deepseek-ai/dsh-commands'
import UserQuestions from '@deepseek-ai/dsh-user-questions'
import PermissionPresets from '@deepseek-ai/dsh-permission-presets'
import * as JsonlPersistence from '@deepseek-ai/dsh-session-persistence-jsonl'
import { LlmAdapter, type GenerateOptions, type LlmResolvedModelInfo, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { join } from 'node:path'

export const name = 'sdk-f43-kernel'

class FixtureModel extends LlmAdapter {
  override resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve({ provider, id: model, name: model })
  }
  override async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const text = options.messages.filter(m => m.source.kind === 'user').flatMap(m => m.content.flatMap(b => b.type === 'text' ? [b.text] : [])).at(-1) ?? ''
    const reply = 'reply:' + text
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text: reply }
    yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

export async function apply(ctx: Context): Promise<void> {
  await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
  await ctx.plugin(AgentLoop, { agents: [] })
  await ctx.plugin(Commands)
  await ctx.plugin(UserQuestions)
  ctx.provide('shell', { sandboxMode: 'workspace-write',
    resolve() { throw new Error('fixture shell is not executable') },
    run() { throw new Error('fixture shell is not executable') },
    start() { throw new Error('fixture shell is not executable') },
  })
  ctx.provide('approval', { config: { policy: 'ask' } })
  await ctx.plugin(PermissionPresets, {})
  await ctx.plugin(JsonlPersistence, { root: join(process.env.DSH_HOME!, 'sessions'), compression: 'none' })
  ctx.get('llm')!.registerAdapter(['mock'], new FixtureModel())
  ctx.get('commands')!.register({
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-command-compact'), name: 'compact', description: 'Fixture compaction',
    handler: () => ({ kind: 'success', text: 'compacted' }),
  })
  ctx.get('commands')!.register({
    definitionId: CommandDefinitionId('@deepseek-ai/dsh-plan-mode'), name: 'plan', description: 'Fixture native question',
    handler: async ({ agent, signal }) => {
      const answer = await ctx.get('userQuestions')!.ask({ agent, signal, questions: [{ id: 'format', question: 'Which format?', options: [{ label: 'CSV' }] }] })
      return { kind: 'success', text: answer.answers[0]!.selected.join(',') }
    },
  })
}
