/** Supply a deterministic user's selections to the headless PTC profile. */
export const name = 'argument-recovery-fixture'
export const inject = ['userQuestions', 'systemPrompt']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Headless test profile. */
export function apply(ctx) {
  ctx.systemPrompt.section({
    name: 'argument-recovery-fixture', order: 0, complete: true,
    text: 'Request the checks and write the chosen file.',
  })
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.systemPrompt.context({
      name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true, text: 'Run the checks in the test workspace.',
    })
  })
  ctx.on('user-questions/request', async request => ({
    answers: request.questions.map(question => ({
      id: question.id,
      selected: question.options.slice(0, question.multiSelect ? 2 : 1).map(option => option.label),
    })),
  }))
}
