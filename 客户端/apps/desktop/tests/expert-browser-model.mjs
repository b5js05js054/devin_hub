/** Scripted requests through the staged expert bundle and the real spawn provider. */
import { LlmAdapter } from '@deepseek-ai/dsh-llm'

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

// Hold each agent's turn until the host has measured the windows created by its native browser call.
async function* windowCheck(messages, origin, actor) {
  const result = messages.findLast(message => message.role === 'tool')
  if (!result) {
    yield* call(actor, 'browser', { commands: [['open', `${origin}/${actor}`]] })
    return
  }
  const text = result.content.map(block => block.text).join('')
  if (result.toolCallId === 'summon-window') {
    yield* answer(text)
    return
  }
  const phase = result.toolCallId === 'hidden' ? 'hidden' : actor
  const observed = await fetch(`${origin}/observe/${phase}`, {
    method: 'POST', body: text, signal: AbortSignal.timeout(120_000),
  })
  const receipt = await observed.text()
  if (!observed.ok) yield* answer(`Window observer failed (${phase}): ${receipt}\n${text}`)
  else if (phase === 'parent') yield* call('summon-window', 'summon_expert', { expert: 'generalist', task: 'Check the expert browser.' })
  else if (phase === 'child') yield* call('hidden', 'browser', { commands: [['get', 'title']], headed: false })
  else yield* answer(receipt)
}

class BrowserExpertModel extends LlmAdapter {
  async *stream({ messages, tools }) {
    const result = messages.findLast(message => message.role === 'tool')
    const text = result?.content.map(block => block.text).join('')
    const task = messages.flatMap(message => message.role === 'user' ? message.content : []).find(block => block.text?.startsWith('Check the expert browser.'))?.text
    if (process.env.EXPERT_BROWSER_WINDOWS) {
      yield* windowCheck(messages, process.env.EXPERT_BROWSER_WINDOWS, task ? 'child' : 'parent')
      return
    }
    const direct = process.env.EXPERT_BROWSER_ACTOR === 'orchestrator'
    const browserTurn = direct || Boolean(task)
    if (result) {
      if (browserTurn && result.toolCallId === 'form-start') {
        yield* call('inspect-form', 'browser', { commands: [['open', process.env.EXPERT_BROWSER_FORM], ['snapshot', '-i']] })
      } else if (browserTurn && result.toolCallId === 'inspect-form' && text?.includes('(os error 10060)')) {
        yield* call('inspect-page', 'browser', { commands: [['snapshot', '-i']] })
      } else if (browserTurn && result.toolCallId === 'inspect-page' && !text?.includes('"Submit"')) {
        // This fixture GET has no side effects. Submit is delivered once, only after inspecting the form.
        yield* call('reopen-form', 'browser', { commands: [['open', process.env.EXPERT_BROWSER_FORM], ['snapshot', '-i']] })
      } else if (browserTurn && text?.includes('$ snapshot -i') && text.includes('"Name"') && text.includes('"Submit"')) {
        yield* call('submit', 'browser', { commands: [
          ['fill', '#name', 'BaiLan'], ['click', '#submit'], ['wait', '#receipt'],
          ['get', 'text', '#receipt'], ['screenshot', 'expert-receipt.png'],
        ] })
      } else {
        yield* answer(text)
      }
      return
    }
    const names = tools.map(tool => tool.name)
    if (!browserTurn) {
      if (!names.includes('browser')) yield* answer('No browser in the selected BaiLan preset.')
      else if (process.env.EXPERT_BROWSER_FORM) yield* call('delegate', 'summon_expert', { expert: 'generalist', task: 'Check the expert browser.' })
      else yield* call('compare-access', 'summon_experts', { experts: ['generalist', 'qa-test-engineer', 'tech-writer'].map(expert => ({
        expert, task: 'Check the expert browser.' + (expert === 'generalist' ? '' : ' Restricted.'), readOnly: true,
      })) })
    } else if (task && names.includes('summon_expert')) {
      yield* answer('The expert can recursively summon another expert.')
    } else if (task?.includes('Restricted.')) {
      if (names.includes('browser')) yield* answer('The restricted tool was advertised.')
      else yield* call('check-denial', 'browser', { commands: [['get', 'title']] })
    } else if (!names.includes('browser')) {
      yield* answer('No browser in the summoned expert preset.')
    } else if (process.env.EXPERT_BROWSER_FORM) {
      yield* call('form-start', 'browser', { commands: [['get', 'title']] })
    } else {
      yield* answer('Browser is available to the summoned expert.')
    }
  }
}

export const name = 'expert-browser-model'
export const inject = ['llm', 'agentPresets']
export function apply(ctx) {
  // The one-shot headless driver has no preset picker. Select the shipped row the same way the UI does.
  ctx.on('agent/created', async ({ agent }) => {
    if (!agent.session.header.parentSession) await ctx.agentPresets.select(agent, 'expert-orchestrator')
  }, { prepend: true })
  ctx.llm.registerAdapter(['deepseek-official'], new BrowserExpertModel())
}
