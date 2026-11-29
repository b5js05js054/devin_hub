/** Replay the desktop preset's ordinary approval instruction with a request for changes. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

export const name = 'expert-plan-confirmation-answer'
export const inject = ['userQuestions', 'systemPrompt', 'tools']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Headless host serving the recorded conversation. */
export function apply(ctx) {
  const patch = new URL('../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/cordis.patch.yml', import.meta.url)
  const instructions = readFileSync(patch, 'utf8').split(/\r?\n/u).filter(line => line.includes('expert-plan-confirmation'))
  assert.equal(instructions.length, 1, 'the registered expert preset must tell its main session how to ask for approval')
  ctx.systemPrompt.section({ name, order: 0, complete: true, text: instructions[0].trim() })
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.tools.restrict({ allow: ['ask_user_question'] })
    agent.ctx.systemPrompt.context({ name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true, text: '在隔离工作区中审阅改版方案。' })
  })
  ctx.on('user-questions/request', async ({ questions }) => {
    const [proposal] = questions
    assert.equal(questions.length, 1)
    assert.equal(proposal.id, 'expert-plan-confirmation')
    assert.equal(proposal.multiSelect, false)
    assert.deepEqual(proposal.options.map(option => option.label), ['同意执行', '调整方案'])
    return { answers: [{ id: proposal.id, selected: ['调整方案'], custom: '先给我看设计稿。' }] }
  })
}
