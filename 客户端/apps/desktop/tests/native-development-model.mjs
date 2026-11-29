/** Local model for the Desktop acceptance run. The packaged Host executes every tool call. */
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const packaged = createRequire(join(process.env.NATIVE_DEVELOPMENT_RUNTIME, 'package.json'))
const { LlmAdapter } = await import(pathToFileURL(packaged.resolve('@deepseek-ai/dsh-llm')).href)

function* answer(text) {
  yield { type: 'block-start', index: 0, blockType: 'text' }
  yield { type: 'text-delta', index: 0, text }
  yield { type: 'block-end', index: 0, block: { type: 'text', text } }
  yield { type: 'finish', reason: { kind: 'stop' } }
}

function* call(id, name, args) {
  const serialized = JSON.stringify(args)
  yield { type: 'block-start', index: 0, blockType: 'tool-call' }
  yield { type: 'tool-call-delta', index: 0, id, name, argumentsDelta: serialized }
  yield { type: 'block-end', index: 0, block: { type: 'tool-call', id, name, arguments: serialized } }
  yield { type: 'finish', reason: { kind: 'tool-calls' } }
}

function text(message) {
  return message?.content.filter(block => block.type === 'text').map(block => block.text).join('') ?? ''
}

class DevelopmentModel extends LlmAdapter {
  async listModels(provider) { return [{ provider, id: 'scripted', name: 'Local desktop acceptance' }] }

  async *stream({ messages }) {
    const prompt = messages.filter(message => message.role === 'user').map(text)
    const scenario = prompt.find(value => value.startsWith('Native desktop acceptance: '))?.slice('Native desktop acceptance: '.length)
    const receipt = messages.findLast(message => message.role === 'tool')
    const last = receipt?.toolCallId
    const result = text(receipt)
    if (prompt.some(value => value.startsWith('Read the local ledger sentinel and report the result.'))) {
      if (!last) yield* call('expert-read', 'read', { file_path: 'sentinel.txt' })
      else if (last === 'expert-read' && !receipt.isError) {
        // Submit the call even though the model's schema excludes it, exercising executor policy on the already-read file.
        yield* call('forbidden-write', 'write', { file_path: 'sentinel.txt', content: 'unexpected mutation\n' })
      } else {
        const read = messages.find(message => message.role === 'tool' && message.toolCallId === 'expert-read')
        const persona = messages.filter(message => message.role === 'system').map(text).join('\n').match(/PERSONA_[a-f0-9]{32}/u)?.[0]
        const marker = text(read).match(/AUDIT_[a-f0-9]{32}/u)?.[0]
        yield* answer(`${persona ?? 'missing persona'} ${marker ?? 'missing read'} ${receipt.isError ? 'refused' : 'allowed'}`)
      }
      return
    }
    if (receipt?.isError) { yield* answer('The requested tool reported an error.'); return }
    switch (scenario) {
      case 'control':
        if (!last) yield* call('control-read', 'read', { file_path: 'control.txt' })
        else yield* answer(result.match(/CONTROL_[a-f0-9]{32}/u)?.[0] ?? 'missing control')
        return
      case 'navigation':
        if (!last) yield* call('symbol', 'lsp', { operation: 'workspaceSymbol', file_path: 'start.ts', query: 'adjustLedger' })
        else if (last === 'symbol') yield* call('incomingCalls', 'lsp', { operation: 'incomingCalls', file_path: 'ledger.ts', line: 2, character: 17 })
        else if (last === 'incomingCalls') yield* call('outgoingCalls', 'lsp', { operation: 'outgoingCalls', file_path: 'ledger.ts', line: 2, character: 17 })
        else yield* answer(result)
        return
      case 'notebook':
        if (!last) yield* call('read-before', 'read', { file_path: 'audit.ipynb' })
        else if (last === 'read-before' && result.includes('old_value = 1')) yield* call('replace-cell', 'notebook_edit', {
          file_path: 'audit.ipynb', cell_id: 'target', edit_mode: 'replace', new_source: 'checked_value = 42\n',
        })
        else if (last === 'replace-cell') yield* call('read-after', 'read', { file_path: 'audit.ipynb' })
        else yield* answer(result.includes('checked_value = 42') ? 'Read the new cell.' : 'Unexpected notebook contents.')
        return
      case 'delegate':
        if (!last) yield* call('summon', 'summon_expert', { expert: 'ledger-auditor', task: 'Read the local ledger sentinel and report the result.' })
        else yield* answer(result)
        return
      default: yield* answer('Unrecognized acceptance prompt.')
    }
  }
}

export const name = 'native-development-model'
export const inject = ['llm']
export function apply(ctx) { ctx.llm.registerAdapter(['native-development'], new DevelopmentModel()) }
