import { expect, it } from 'vitest'
import { ToolCallId, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { routePtcWrites } from '../src/ptc-write.ts'

it.each([true, false])('preserves incomplete write deltas when the stream ends (aborted=%s)', async (aborted) => {
  const chunks: StreamChunk[] = [{ type: 'tool-call-delta', index: 0, id: ToolCallId('partial'), name: 'write', argumentsDelta: '{' }]
  if (aborted) chunks.push({ type: 'finish', reason: { kind: 'aborted', failure: { code: 'ABORTED', message: 'Cancelled' } } })

  async function* interruptedReply() { yield* chunks }
  const recovered = routePtcWrites(interruptedReply(), {
    provider: 'relay', model: 'relay-large', messages: [],
    tools: [{ name: 'run_code', description: 'Execute a TypeScript program against the available tools.', parameters: {} }],
  })
  const result: StreamChunk[] = []
  for await (const chunk of recovered) result.push(chunk)
  expect(result).toEqual(chunks)
})
