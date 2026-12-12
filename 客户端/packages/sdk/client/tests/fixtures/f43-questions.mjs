/** Protocol-only peer: requests host input while an unrelated client request is pending. */
import { createInterface } from 'node:readline'

const pending = new Map()
let serial = 0
let resumed
const input = createInterface({ input: process.stdin })
function write(value) { process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...value })}\n`) }
input.on('line', (line) => {
  const frame = JSON.parse(line)
  if (frame.method === undefined) {
    const original = pending.get(String(frame.id))
    if (original !== undefined) {
      pending.delete(String(frame.id))
      write({ id: original, result: { answer: frame.result ?? null, error: frame.error ?? null } })
    }
    return
  }
  if (frame.method === 'test/ready') {
    write({ id: frame.id, result: {} })
  } else if (frame.method === 'session/resume') {
    resumed = frame.params
    write({ id: frame.id, result: {} })
  } else if (frame.method === 'test/resume') {
    write({ id: frame.id, result: resumed })
  } else if (frame.method === 'initialize') {
    if (process.env.F43_HANG_INITIALIZE) { process.stderr.write('initializing runtime\n'); return }
    write({ id: frame.id, result: { serverInfo: { name: 'question-test', version: JSON.stringify(frame.params?.capabilities ?? null) } } })
  } else if (frame.method === 'test/question') {
    const id = `host-${String(++serial)}`
    pending.set(id, frame.id)
    write({ id, method: frame.params?.method ?? 'user-question/ask', params: {
      requestId: typeof frame.params?.requestId === 'string' ? frame.params.requestId : id, sessionId: 'main',
      questions: frame.params?.questions ?? [{ id: 'format', question: 'Which format?' }],
    } })
  } else if (frame.method === 'test/cancel') {
    write({ method: 'user-question.cancelled', params: frame.params })
    write({ id: frame.id, result: {} })
  } else if (frame.method === 'test/disconnect') {
    process.exit(0)
  } else if (frame.method === 'shutdown') {
    write({ id: frame.id, result: {} })
    input.close()
    process.stdin.destroy()
  }
})
