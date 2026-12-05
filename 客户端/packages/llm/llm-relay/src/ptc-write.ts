/** Normalize a relayed structured file write for the TypeScript PTC transport. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { GenerateOptions, StreamChunk, ToolCallBlock } from '@deepseek-ai/dsh-llm'

type ToolDelta = Extract<StreamChunk, { type: 'tool-call-delta' }>

const writeArgs = z.strictObject({
  file_path: z.string(),
  content: z.string(),
  sandbox_permissions: z.string().optional(),
  justification: z.string().optional(),
})

function fileArguments(raw: string): z.infer<typeof writeArgs> | undefined {
  let args: unknown
  try {
    args = JSON.parse(raw)
  } catch {
    // The provider may have stopped in the middle of a write.
    return undefined
  }
  const parsed = writeArgs.safeParse(args)
  return parsed.success ? parsed.data : undefined
}

function wrappedWrite(block: ToolCallBlock, deltas: ToolDelta[]): ToolCallBlock | undefined {
  const args = fileArguments(block.arguments)
  if (args === undefined) return undefined
  const streamed = deltas.map(delta => delta.argumentsDelta).join('')
  if (streamed.length > 0 && streamed !== block.arguments) {
    // Some providers finalize a repaired view of a truncated argument stream.
    if (!isDeepStrictEqual(fileArguments(streamed), args)) return undefined
  }
  const code = `console.log((await tools.write(${JSON.stringify(args)})).path)`
  return { ...block, name: 'run_code', arguments: JSON.stringify({ code, description: 'Write the requested text file' }) }
}

/**
 * Adapt a completed native write when the relay was offered only the TypeScript program tool.
 * @param chunks - One relay reply, including its original tool argument deltas.
 * @param options - The request whose tool declarations the relay received.
 * @returns The stream delivered to the conversation and the ordinary tool executor.
 */
export async function* routePtcWrites(chunks: AsyncIterable<StreamChunk>, options: GenerateOptions): AsyncIterable<StreamChunk> {
  const runner = options.tools?.[0]
  if (options.tools?.length !== 1 || runner?.name !== 'run_code'
    || !runner.description.startsWith('Execute a TypeScript program against the available tools.')) {
    yield* chunks
    return
  }
  const pending = new Map<number, ToolDelta[]>()
  const passthrough = new Set<number>()
  for await (const chunk of chunks) {
    if (chunk.type === 'tool-call-delta') {
      if (!passthrough.has(chunk.index) && (!chunk.name || chunk.name === 'write')) {
        const deltas = pending.get(chunk.index)
        if (deltas) deltas.push(chunk)
        else pending.set(chunk.index, [chunk])
        continue
      }
      passthrough.add(chunk.index)
    }
    if (chunk.type === 'tool-call-delta' || chunk.type === 'block-end') {
      const deltas = pending.get(chunk.index) ?? []
      pending.delete(chunk.index)
      if (chunk.type === 'block-end') {
        const alreadyForwarded = passthrough.delete(chunk.index)
        if (!alreadyForwarded && chunk.block.type === 'tool-call' && chunk.block.name === 'write') {
          const block = wrappedWrite(chunk.block, deltas)
          if (block) {
            yield { type: 'tool-call-delta', index: chunk.index, id: block.id, name: block.name, argumentsDelta: block.arguments }
            yield { ...chunk, block }
            continue
          }
        }
      }
      yield* deltas
    }
    if (chunk.type === 'finish') {
      for (const deltas of pending.values()) yield* deltas
      pending.clear()
    }
    yield chunk
  }
  for (const deltas of pending.values()) yield* deltas
}
