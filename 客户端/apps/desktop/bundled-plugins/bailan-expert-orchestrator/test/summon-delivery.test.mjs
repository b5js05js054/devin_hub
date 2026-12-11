import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_MAX_RESULT_BYTES,
  MIN_MAX_RESULT_BYTES,
  normalizeMaxResultBytes,
  prepareSummonResult,
  renderSummonResult,
} from '../lib/summon-result.js'
import { executionFromSession } from '../lib/summon-execution.js'

const header = (tools = [{ name: 'read' }]) => ({
  config: { provider: 'relay', model: 'model-x', reasoningEffort: 'high' },
  tools,
})

function spillStore(ref = { locator: 'spill://result-1', bytes: 10000, retrievalHint: 'read spill://result-1' }) {
  const calls = []
  return {
    calls,
    async saveText(input) {
      calls.push(input)
      return ref
    },
  }
}

test('result budget defaults to 32 KiB and rejects values below 4 KiB', () => {
  assert.equal(DEFAULT_MAX_RESULT_BYTES, 32 * 1024)
  assert.equal(MIN_MAX_RESULT_BYTES, 4096)
  assert.equal(normalizeMaxResultBytes(undefined), DEFAULT_MAX_RESULT_BYTES)
  assert.equal(normalizeMaxResultBytes(4096), 4096)
  assert.throws(() => normalizeMaxResultBytes(4095), /4096/u)
  assert.throws(() => normalizeMaxResultBytes('4096'), /integer/u)
})

test('execution metadata comes only from the child request header', () => {
  assert.deepEqual(executionFromSession({ requestHeader: () => header() }), {
    provider: { value: 'relay', source: 'request-header' },
    model: { value: 'model-x', source: 'request-header' },
    reasoningEffort: { value: 'high', source: 'request-header' },
    toolMode: { value: 'native', source: 'request-header' },
  })
  assert.equal(executionFromSession({ requestHeader: () => header([{ name: 'run_code' }]) }).toolMode.value, 'ptc')
  assert.equal(executionFromSession({ requestHeader: () => undefined }).provider.source, 'unknown')
})

test('small and multibyte results are returned as complete JSON within the final byte budget', async () => {
  const value = { expert: 'reader', answer: '中文答案🙂', execution: executionFromSession({ requestHeader: () => header() }) }
  const result = await prepareSummonResult(value, { maxResultBytes: 4096 })
  const rendered = renderSummonResult(result)
  assert.deepEqual(JSON.parse(rendered), result)
  assert.equal(result.delivery.truncated, false)
  assert.equal(result.delivery.bytes, Buffer.byteLength(rendered))
  assert.ok(result.delivery.bytes <= 4096)
})

test('an exact final-byte limit remains complete rather than spilling', async () => {
  const value = { expert: 'reader', answer: '', execution: executionFromSession({ requestHeader: () => header() }) }
  const first = await prepareSummonResult(value, { maxResultBytes: 4096 })
  value.answer = 'x'.repeat(4096 - first.delivery.bytes - 1)
  const exact = await prepareSummonResult(value, { maxResultBytes: 4096 })
  assert.equal(exact.delivery.truncated, false)
  assert.equal(exact.delivery.bytes, 4096)
})

test('oversized answers spill the full raw result before returning a bounded reference', async () => {
  const store = spillStore()
  const value = { expert: 'reader', answer: '界'.repeat(10000), execution: executionFromSession({ requestHeader: () => header() }) }
  const result = await prepareSummonResult(value, {
    maxResultBytes: 4096,
    spillStore: store,
    owner: { sessionId: 'parent-session' },
    source: { kind: 'tool', toolName: 'summon_expert', callId: 'call-1', label: 'result' },
  })
  assert.equal(result.delivery.truncated, true)
  assert.equal(result.delivery.spill.locator, 'spill://result-1')
  assert.equal(store.calls.length, 2)
  assert.match(store.calls[0].content, /界界界/u)
  assert.ok(result.delivery.bytes <= 4096)
  assert.equal(Object.hasOwn(result, 'answer'), false)
})


test('oversized batches keep every expert status in the inline envelope', async () => {
  const store = spillStore()
  const value = { results: [
    { expert: 'reader-a', ok: true, answer: '中文'.repeat(5000) },
    { expert: 'reader-b', ok: false, error: 'unavailable' },
  ] }
  const result = await prepareSummonResult(value, {
    maxResultBytes: 4096, spillStore: store, owner: { sessionId: 'parent-session' },
    source: { kind: 'tool', toolName: 'summon_experts', callId: 'call-batch', label: 'results' },
  })
  assert.equal(result.delivery.truncated, true)
  assert.deepEqual(result.results, [
    { expert: 'reader-a', ok: true },
    { expert: 'reader-b', ok: false, error: 'unavailable' },
  ])
  assert.ok(result.delivery.bytes <= 4096)
  assert.deepEqual(JSON.parse(store.calls[0].content), value)
})

test('a spilled single refusal retains its reason and a readable checkout diagnostic', async () => {
  const store = spillStore()
  const value = { expert: 'reader', ok: false, error: '专家已拒绝本次任务（stopReason=refusal）', diagnostic: '目录'.repeat(3000) }
  const result = await prepareSummonResult(value, { maxResultBytes: 4096, spillStore: store })
  assert.equal(result.delivery.truncated, true)
  assert.equal(result.error, value.error)
  assert.equal(result.delivery.bytes, Buffer.byteLength(renderSummonResult(result)))
  assert.ok(result.delivery.bytes <= 4096)
  assert.deepEqual(JSON.parse(store.calls[0].content), value)
})

test('a multibyte diagnostic preview stops at the first code point that cannot fit', async () => {
  const error = '界'.repeat(1000) + 'END'
  const value = { results: [{ expert: 'reader', ok: false, error }, { expert: 'peer', ok: true, answer: 'x'.repeat(5000) }] }
  const result = await prepareSummonResult(value, { maxResultBytes: 4096, spillStore: spillStore() })
  assert.equal(result.results[0].error, '界'.repeat(170))
})

test('a spilled batch is readable with the default per-line read bound', async () => {
  const store = spillStore()
  const value = { results: Array.from({ length: 4 }, (_, index) => ({ expert: `reader-${index}`, ok: true, answer: '证据'.repeat(400) })) }
  await prepareSummonResult(value, { maxResultBytes: 4096, spillStore: store })
  assert.deepEqual(JSON.parse(store.calls[0].content), value)
  assert.ok(store.calls[0].content.split('\n').every(line => line.length <= 2000))
})

test('an oversized single string has a line-bounded reversible read reference', async () => {
  const store = spillStore()
  const value = { expert: 'reader', answer: '中文🙂\n'.repeat(5000) }
  const result = await prepareSummonResult(value, { maxResultBytes: 4096, spillStore: store })
  assert.equal(store.calls.length, 2)
  assert.deepEqual(JSON.parse(store.calls[0].content), value)
  const lines = store.calls[1].content.trimEnd().split('\n')
  assert.ok(lines.every(line => line.length <= 2000))
  assert.deepEqual(JSON.parse(lines.map(line => JSON.parse(line)).join('')), value)
  assert.match(result.delivery.spill.retrievalHint, /JSON/u)
  assert.ok(result.delivery.bytes <= 4096)
})

test('overflowing batch error summaries keep the saved spill reference readable', async () => {
  const store = spillStore()
  const value = { results: Array.from({ length: 8 }, (_, index) => ({
    expert: '读取者-' + index, ok: false, error: '界'.repeat(1000) + 'END',
  })) }
  const result = await prepareSummonResult(value, { maxResultBytes: 4096, spillStore: store })
  assert.equal(result.delivery.truncated, true)
  assert.ok(result.delivery.bytes <= 4096)
  assert.equal(result.delivery.bytes, Buffer.byteLength(renderSummonResult(result)))
  assert.equal(result.results.length, 8)
  for (const [index, item] of result.results.entries()) {
    assert.equal(item.ok, false)
    assert.equal(item.expert, value.results[index].expert)
    assert.ok(item.error && value.results[index].error.startsWith(item.error), 'An inline error is a prefix of the saved diagnostic')
  }
  assert.match(result.delivery.spill.locator, /spill/u)
  assert.deepEqual(JSON.parse(store.calls[0].content), value)
})

test('keeps the original result when saving the line-readable copy fails', async () => {
  const store = spillStore()
  const result = await prepareSummonResult({ expert: 'reader', answer: '界'.repeat(6000) }, {
    maxResultBytes: 4096,
    spillStore: { async saveText(input) {
      if (input.suggestedName === 'summon-result-chunks.jsonl') throw new Error('copy unavailable')
      return store.saveText(input)
    } },
  })
  assert.equal(result.delivery.spill.locator, 'spill://result-1')
  assert.equal(result.delivery.spill.readable, undefined)
  assert.ok(Buffer.byteLength(renderSummonResult(result)) <= 4096)
})

test('oversized answers fail instead of claiming truncation when spill is unavailable', async () => {
  const value = { expert: 'reader', answer: 'x'.repeat(10000) }
  await assert.rejects(
    prepareSummonResult(value, { maxResultBytes: 4096 }),
    /spill/u,
  )
})
