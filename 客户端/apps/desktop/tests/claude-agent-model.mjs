/** Scripted model for a real local agent, including a follow-up after its temporary preset is unregistered. */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

function* reply(text) {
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

const textOf = message => message.content.map(block => block.text ?? '').join('')

function* checkNotebook(name, results, tools) {
  const file_path = `${name}.ipynb`
  if (!results.length) yield* call('read-cell', 'read', { file_path })
  else if (results.length === 1) yield* call('edit-cell', 'notebook_edit', { file_path, cell_index: 0, edit_mode: 'replace', new_source: 'Reviewed cell' })
  else yield* reply(`NOTEBOOK ${name} ${JSON.stringify({
    offered: tools.map(tool => tool.name).sort(), read: textOf(results[0]), denied: results[1].isError, result: textOf(results[1]),
  })}`)
}

class LocalReviewer extends LlmAdapter {
  constructor(resume) { super(); this.resume = resume }
  async *stream({ messages, tools, model }) {
    const system = messages.filter(message => message.role === 'system').map(textOf).join('\n')
    const results = messages.filter(message => message.role === 'tool')
    if (system.includes('LOCAL_PTC_READER')) {
      if (!results.length) yield* call('read-marker', 'read', { file_path: 'sample.txt' })
      else if (results.length === 1) yield* call('native-probe', 'run_code', { description: 'Check tool availability', code: 'return 1' })
      else yield* reply(`CHILD_TOOLS [${tools.map(tool => tool.name).join(',')}] READ ${textOf(results[0])} PTC_DENIED ${results[1].isError} ${textOf(results[1])}`)
      return
    }
    if (messages.some(message => message.role === 'user' && textOf(message).includes('Delegate the PTC reader.'))) {
      if (!results.length) {
        yield* call('delegate', 'run_code', { description: 'Ask the local reader', code: 'return await tools.summon_expert({expert: "reader", task: "Read the sample.", readOnly: true})' })
      } else if (results.at(-1).source.callId === 'collect' || results.at(-1).isError) {
        yield* reply(`PARENT_TOOLS ${tools.map(tool => tool.name).join(',')}\n${textOf(results.at(-1))}`)
      } else {
        yield* call('collect', 'run_code', { description: 'Receive the local reader output', code: 'const [job] = await tools.job_list({}); return (await tools.job_output({job_id: job.id, wait: true, timeout_ms: 60000})).text', timeoutMs: 75000 })
      }
      return
    }
    const notebook = /LOCAL_NOTEBOOK_CASE ([a-z-]+)/u.exec(system)?.[1]
    if (notebook) { yield* checkNotebook(notebook, results, tools); return }
    if (messages.some(message => message.role === 'user' && textOf(message).includes('Exercise notebook policies.'))) {
      if (!results.length) yield* call('notebooks', 'summon_experts', { experts: ['read-only', 'cell-editor', 'deny-edit', 'deny-write'].map(expert => ({ expert, task: 'Check the local notebook.', readOnly: expert !== 'cell-editor' })) })
      else yield* reply(textOf(results.at(-1)))
      return
    }
    if (!system.includes('LOCAL_REVIEWER_PERSONA')) {
      if (!results.length) yield* call('roster', 'list_experts', { bySource: '.file-layer' })
      else if (results.length === 1 && textOf(results[0]).includes('Local project review')) {
        yield* call('summon', 'summon_expert', { expert: 'local-reviewer', task: 'Inspect the local test files.' })
      } else if (results.at(-1).source.callId === 'summon' && !results.at(-1).isError) {
        // The resumed child also sends a completion notice. Issue exactly one follow-up.
        this.followup ??= this.resume()
        yield* reply(`PARENT_MODEL ${model}\nFIRST ${textOf(results.at(-1))}\nRESUMED ${await this.followup}`)
      } else yield* reply(textOf(results.at(-1)))
      return
    }
    const resumed = messages.some(message => message.role === 'user' && textOf(message).includes('Recheck the saved permission.'))
    const prefix = resumed ? 'again-' : 'first-'
    const current = results.filter(message => message.source.callId.startsWith(prefix))
    switch (current.length) {
      case 0: yield* call(prefix + 'read', 'read', { file_path: 'sample.txt' }); return
      case 1: yield* call(prefix + 'write', 'write', { file_path: 'must-stay-absent.txt', content: 'unexpected write' }); return
      case 2: yield* call(prefix + 'notebook', 'notebook_edit', {}); return
      default: yield* reply(JSON.stringify({ model, offered: tools.map(tool => tool.name).sort(), read: textOf(current[0]), writeDenied: current[1].isError, write: textOf(current[1]), notebookDenied: current[2].isError, notebook: textOf(current[2]) }))
    }
  }
}

export const name = 'claude-agent-local-model'
export const inject = ['llm', 'subagents', 'agents', 'agentPresets']
export function apply(ctx) {
  let parent
  let childId
  ctx.on('agent/created', async ({ agent }) => {
    if (!agent.session.header.parentSession) {
      parent = agent
      await ctx.agentPresets.select(agent, 'expert-orchestrator')
    }
  }, { prepend: true })
  ctx.on('subagent/start', info => { if (info.provider === 'spawn' && info.local) childId = info.id })
  ctx.llm.registerAdapter(['deepseek-official'], new LocalReviewer(async () => {
    if (!childId) throw new Error('Local spawn was not observed')
    await ctx.subagents.drainChildren(parent, [childId])
    const end = Promise.withResolvers()
    const dispose = ctx.on('subagent/end', info => {
      if (info.id === childId) end.resolve((info.lastAssistantMessage ?? []).map(block => block.text ?? '').join(''))
    })
    try {
      await ctx.subagents.sendMessage(parent, childId, [{ type: 'text', text: 'Recheck the saved permission.' }], { signal: AbortSignal.timeout(45_000) })
      return await end.promise
    } finally { dispose() }
  }))
}
