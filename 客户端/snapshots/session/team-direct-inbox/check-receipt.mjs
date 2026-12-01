/** Verify the send receipt against the message accepted by the running child. */
import assert from 'node:assert/strict'

export const name = 'team-direct-inbox-receipt'
export const inject = ['sessions', 'systemPrompt']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Headless scenario context. */
export function apply(ctx) {
  const deliveries = []
  ctx.on('session/event', (session, event) => {
    if (session.header.parentSession === undefined || event.type !== 'agent/inbox/spliced') return
    for (const message of event.data.inserted) {
      if (message.source.kind === 'agent-message') deliveries.push({ target: event.data.target, message })
    }
  })
  ctx.on('agent/created', ({ agent }) => {
    // Render the real directory in Bash path syntax, including under Git Bash on Windows.
    if (process.platform === 'win32') {
      agent.ctx.systemPrompt.context({
        name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'), required: true,
        interpolate: false, text: `Current working directory: ${JSON.stringify(agent.session.header.cwd.replaceAll('\\', '/'))}.`,
      })
    }
    if (agent.session.header.parentSession !== undefined) return
    let verified = false
    agent.ctx.on('tools/post-execute', async (exec, result, next) => {
      if (exec.name === 'send_message') {
        assert.equal(result.isError, false)
        assert.equal(deliveries.length, 1)
        const { target, message } = deliveries[0]
        assert.equal(target, 'next-step')
        assert.deepEqual(message.source, { kind: 'agent-message', form: 'relay', senderSessionId: agent.id })
        assert.deepEqual(message.content, [{ type: 'text', text: 'Team message from lead:' }, { type: 'text', text: exec.arguments.message }])
        assert.equal(typeof message.id, 'string')
        assert.ok(message.id.length > 0)
        assert.deepEqual(result.value, { sent: true, messageId: message.id })
        verified = true
      }
      return next()
    })
    agent.ctx.on('agent/turn-stopping', () => assert.ok(verified, 'missing accepted Team inbox receipt'))
  })
}
