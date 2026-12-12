/** Runtime completion status remains visible without replaying completed actions. */
import { Context } from '@deepseek-ai/cordis'
import { ToolCallId } from '@deepseek-ai/dsh-llm'
import PtcRuntime, { type PtcRunRequest, type PtcRunResult, type PtcRunSpec } from '@deepseek-ai/dsh-ptc-runtime'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import { expect, it, onTestFinished } from 'vitest'

class TruncatedRuntime extends PtcRuntime {
  readonly language = 'typescript'
  readonly isolation = 'fixture'
  resolve(request: PtcRunRequest): PtcRunSpec { return { ...request, cwd: process.cwd(), timeoutMs: 5000 } }
  run(): Promise<PtcRunResult> { return Promise.resolve({ logs: ['completed prefix'], value: 3, outputTruncated: true }) }
}

it('preserves truncated success metadata and tells the model not to repeat completed actions', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose() })
  await ctx.plugin(SystemPrompt, {})
  await ctx.plugin(ToolRuntime, { mode: 'ptc' })
  await ctx.plugin(TruncatedRuntime)
  const result = await ctx.tools.execute({ name: 'run_code', callId: ToolCallId('truncated'),
    arguments: { code: 'return 3', description: 'Read completed program result' }, signal: new AbortController().signal })
  expect(result).toMatchObject({ isError: false, value: { logs: ['completed prefix'], result: 3, outputTruncated: true } })
  expect(result.content).toEqual([{ type: 'text', text: 'completed prefix\n3\nProgram completed. Output was truncated; read current state for missing information without repeating completed actions.' }])
})
