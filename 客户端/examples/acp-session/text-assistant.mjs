/** Deterministic local text peer for the ACP session profile. */
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const lines = createInterface({ input: process.stdin, crlfDelay: Infinity })
process.stdout.on('error', (error) => {
  if (error.code === 'EPIPE') process.exit(0)
  throw error
})
const stateDirectory = process.argv[2]
const recovery = process.env.ACP_FIXTURE_RECOVERY ?? 'resume'
let cancelled = false
let sessionId
let previous = ''
let nextId = 0
const pending = new Map()
function permission(params) {
  const id = ++nextId
  const result = Promise.withResolvers()
  pending.set(id, result.resolve)
  write({ id, method: 'session/request_permission', params })
  return result.promise
}
function write(message) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n') }
async function handle({ method, params }) {
  switch (method) {
    case 'initialize': return { protocolVersion: 1, agentCapabilities: recovery === 'resume' ? { sessionCapabilities: { resume: {} } } : { loadSession: recovery === 'load' }, authMethods: [] }
    case 'session/new': {
      await mkdir(stateDirectory, { recursive: true })
      sessionId = randomUUID()
      await writeFile(join(stateDirectory, sessionId + '.txt'), '', { flag: 'wx', mode: 0o600 })
      return { sessionId }
    }
    case 'session/resume':
    case 'session/load': {
      if (method !== 'session/' + recovery || !/^[a-f0-9-]{36}$/u.test(params.sessionId)) throw new Error('Unknown session')
      previous = await readFile(join(stateDirectory, params.sessionId + '.txt'), 'utf8')
      sessionId = params.sessionId
      if (method === 'session/load') write({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: previous } } } })
      return {}
    }
    case 'session/prompt': {
      if (params.sessionId !== sessionId) throw new Error('Unknown session')
      cancelled = false
      const text = params.prompt.map(p => p.text).join('')
      if (text.startsWith('review ')) {
        const decision = await permission({ sessionId, toolCall: { toolCallId: 'review-' + nextId, kind: 'read', title: 'Review submitted text', rawInput: { text: text.slice(7) } },
          options: [{ optionId: 'always', kind: 'allow_always', name: 'Always allow' }, { optionId: 'once', kind: 'allow_once', name: 'Allow once' }] })
        if (cancelled) return { stopReason: 'cancelled' }
        const answer = decision?.outcome?.optionId === 'once' ? 'Reviewed ' + text.slice(7) : 'Review denied'
        write({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: answer } } } })
        return { stopReason: 'end_turn' }
      } else if (text !== 'previous') {
        previous = text
        await writeFile(join(stateDirectory, sessionId + '.txt'), previous)
      }
      write({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: previous } } } })
      return { stopReason: 'end_turn' }
    }
    default: throw new Error('Unsupported method')
  }
}
lines.on('line', async line => {
  const req = JSON.parse(line)
  if (!req.method) {
    pending.get(req.id)?.(req.result)
    pending.delete(req.id)
    return
  }
  if (req.id === undefined) {
    if (req.method === 'session/cancel' && req.params.sessionId === sessionId) {
      cancelled = true
      for (const answer of pending.values()) answer({ outcome: { outcome: 'cancelled' } })
      pending.clear()
    }
    return
  }
  try { write({ id: req.id, result: await handle(req) }) }
  catch (error) { write({ id: req.id, error: { code: -32601, message: error.message } }) }
})
