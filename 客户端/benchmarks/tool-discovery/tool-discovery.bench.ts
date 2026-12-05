/** Measure cold declarations, Messages requests and successful reads using fixed public labels. */
import { Buffer } from 'node:buffer'
import { expect, it } from 'vitest'
import { SessionId } from '@deepseek-ai/dsh-session'
import { publicLabels } from '../../packages/mcp/mcp-client/tests/discovery-labels.ts'
import { withDiscoveryHost } from './composition.ts'
import { end, MODEL, server, sse, start, textEvents, user } from '../../packages/llm/llm-deepseek/tests/helpers.ts'

const TRIALS = 3
const REQUEST = 'Read the label on public specimen violet.'
const TARGET = 'mcp__labels__read_label_000'

function callEvents(name: string, args: Record<string, string>, id: number) {
  return [start,
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'read-' + String(id), name, input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(args) } },
    { type: 'content_block_stop', index: 0 }, ...end('tool_use'),
  ]
}

interface Run {
  packetBytes: number
  declarationBytes: number
  rounds: number
  calls: number
  successfulCalls: number
  successfulReads: number
}

async function trial(count: number, discovery: boolean): Promise<Run> {
  const labels = await publicLabels(count)
  try {
    const http = await server((response, round) => {
      const body = http.requests[round - 1]!.body
      const names = (body.tools as { name: string }[] | undefined)?.map(tool => tool.name) ?? []
      const messages = body.messages as { role: string; content: { type: string; content?: unknown }[] }[]
      const results = messages.flatMap(message => message.content.filter(block => block.type === 'tool_result'))
      const previous = JSON.stringify(results.at(-1)?.content)
      let reply: unknown[] = textEvents
      if (round <= 4 && names.includes(TARGET) && !previous?.includes('Violet specimen 43')) {
        reply = callEvents(TARGET, {}, round)
      } else if (round === 1 && names.includes('tool_discovery')) {
        reply = callEvents('tool_discovery', { action: 'search', query: 'violet' }, round)
      } else if (round === 2 && names.includes('tool_discovery') && previous?.includes(TARGET)) {
        reply = callEvents('tool_discovery', { action: 'activate', query: TARGET }, round)
      }
      response.end(sse(reply))
    })
    try {
      return await withDiscoveryHost(discovery, http.url, labels.url, async (ctx) => {
        const agent = await ctx.agentLoop.create(SessionId('public-label'), { provider: 'deepseek-official', model: MODEL })
        agent.followup(user(REQUEST))
        await agent.whenIdle()
        const events = agent.session.snapshotEvents()
        const last = events.at(-1)
        expect(last, JSON.stringify(last?.data)).toMatchObject({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
        const results = events.filter(event => event.type === 'tool/result').map(event => event.data.message)
        const first = http.requests[0]!
        if (discovery && count > 0) {
          expect(first.body.tools).toMatchObject([{ name: 'tool_discovery' }])
        } else {
          expect(first.body.tools ?? []).toHaveLength(count)
        }
        expect(labels.reads).toEqual(count === 0 ? [] : ['read_label_000'])
        const bytes = Number(first.headers['content-length'])
        expect(bytes).toBe(Buffer.byteLength(JSON.stringify(first.body)))
        return {
          packetBytes: bytes,
          declarationBytes: first.body.tools === undefined ? 0 : Buffer.byteLength(JSON.stringify(first.body.tools)),
          rounds: http.requests.length, calls: results.length,
          successfulCalls: results.filter(result => !result.isError).length,
          successfulReads: results.filter(result => !result.isError && result.content.some(block => block.type === 'text' && block.text === 'Violet specimen 43')).length,
        }
      })
    } finally {
      await http.close()
    }
  } finally {
    await labels.close()
  }
}

it.each([0, 20, 200])('measures %i available declarations through a cold Agent', async (count) => {
  for (const discovery of [false, true]) {
    const runs: Run[] = []
    for (let i = 0; i < TRIALS; i++) runs.push(await trial(count, discovery))
    const first = runs[0]!
    expect(runs.every(run => run.rounds === first.rounds && run.packetBytes === first.packetBytes)).toBe(true)
    const sum = (field: 'calls' | 'successfulCalls' | 'successfulReads') => runs.reduce((total, run) => total + run[field], 0)
    console.info(JSON.stringify({ count, discovery, trials: TRIALS, packetBytes: first.packetBytes, declarationBytes: first.declarationBytes,
      rounds: first.rounds, successfulCalls: sum('successfulCalls'), calls: sum('calls'), successfulReads: sum('successfulReads') }))
    expect(first.rounds).toBe(count === 0 ? 1 : discovery ? 4 : 2)
    expect(sum('successfulCalls')).toBe(sum('calls'))
    expect(sum('successfulReads')).toBe(count === 0 ? 0 : TRIALS)
  }
})
