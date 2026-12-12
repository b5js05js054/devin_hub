/** Test-only stdio peer shared by the TypeScript and Python SDK regressions. */
import { createInterface } from 'node:readline'

let seq = 0
function send(frame) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...frame }) + '\n') }
function notify(method, params) { send({ method, params }) }
function event(sessionId, type, data) { notify('session.event', { sessionId, event: { type, data, seq: seq++, time: 0 } }) }

createInterface({ input: process.stdin }).on('line', (line) => {
  const frame = JSON.parse(line)
  const respond = result => send({ id: frame.id, result })
  if (frame.method === 'initialize') {
    respond({ serverInfo: { name: 'f43-peer', version: '1' } })
  } else if (frame.method === 'session/query') {
    const { sessionId, contentBlocks } = frame.params
    const text = contentBlocks[0].text
    if (text === '/compact') {
      event(sessionId, 'command/run', { commandId: 'cmd-1', name: 'compact', source: { kind: 'user' } })
      event(sessionId, 'command/done', { commandId: 'cmd-1', kind: 'success', text: 'compacted' })
      notify('session.query.completed', { sessionId, commandId: 'cmd-1', finalResponse: 'compacted', finishReason: 'completed' })
      respond({ kind: 'command', execution: { commandId: 'cmd-1', result: { kind: 'success', text: 'compacted' } } })
    } else {
      event(sessionId, 'assistant/message', { message: { content: [{ type: 'text', text: 'before receipt' }] } })
      event(sessionId, 'agent/inbox/spliced', { inserted: [{ id: 'input-1' }] })
      notify('subagent.started', { parentSessionId: sessionId, childSessionId: 'child' })
      event('child', 'assistant/message', { message: { content: [{ type: 'text', text: 'child answer' }] } })
      event('unrelated', 'assistant/message', { message: { content: [{ type: 'text', text: 'unrelated answer' }] } })
      event(sessionId, 'assistant/message', { message: { content: [{ type: 'text', text: 'reply:' + text }] } })
      event(sessionId, 'turn/end', { reason: { kind: 'completed' } })
      notify('session.status', { sessionId, status: 'idle' })
      respond({ kind: 'prompt', messageId: 'input-1' })
    }
  } else if (frame.method === 'shutdown') {
    respond({})
    setImmediate(() => process.exit(0))
  } else {
    send({ id: frame.id, error: { code: -32601, message: 'run must use session/query' } })
  }
})
