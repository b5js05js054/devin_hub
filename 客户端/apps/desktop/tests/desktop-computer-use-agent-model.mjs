/** Keyless model at the same adapter interface used by an ordinary Desktop conversation. */
import { writeFileSync } from 'node:fs'
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

export const inject = ['llm']

const prefix = 'mcp__wincu__windows_computer_use_'
const management = prefix + 'tools'
const health = prefix + 'health'

function* call(id, name, args) {
  const json = JSON.stringify(args)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: json }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: json } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

/** Record only the wincu declarations and replies received on the adapter's model requests. */
export function apply(ctx, { report, prompt, probeDisabled }) {
  const offers = []
  class HealthModel extends LlmAdapter {
    async listModels() { return [{ id: 'health-check', name: 'Health check' }] }

    async *stream({ messages, tools }) {
      const task = messages.find(message => message.role === 'user' && message.content.some(block => block.text === prompt))
      if (!task) throw new Error('The health-check model received an unexpected task')
      const names = (tools ?? []).map(tool => tool.name).filter(name => name.startsWith(prefix)).sort()
      offers.push(names)
      const replies = messages.filter(message => message.role === 'tool').map(message => ({
        id: message.toolCallId, error: message.isError === true,
        text: message.content.filter(block => block.type === 'text').map(block => block.text).join('\n'),
      }))
      if (offers.length === 1 && names.includes(management)) {
        yield* call('enable-health', management, { operation: 'enable', names: ['health'] })
      } else if (!probeDisabled && offers.length === 2 && !names.includes(health) && names.includes(management)) {
        yield* call('describe-health', management, { operation: 'describe', names: ['health'] })
      } else if (offers.length <= 3 && !replies.some(reply => reply.id === 'read-health') && (names.includes(health) || probeDisabled)) {
        // The disabled case also asks by known name to exercise the dispatcher's refusal.
        yield* call('read-health', health, {})
      } else {
        writeFileSync(report, JSON.stringify({ offers, replies }))
        const text = 'Finished the local health check.'
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'text-delta', index: 0, text }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
  }
  ctx.effect(() => ctx.llm.registerAdapter(['computer-use-test'], new HealthModel()))
}
