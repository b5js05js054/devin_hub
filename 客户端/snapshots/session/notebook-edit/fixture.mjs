/** Keep the replay's prompt and tool list specific to editing one notebook. */
export const name = 'notebook-session-fixture'
export const inject = ['systemPrompt', 'tools']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Headless test profile. */
export function apply(ctx) {
  ctx.systemPrompt.section({ name: 'notebook-fixture', order: 0, complete: true, text: 'Read the notebook and edit its selected cell.' })
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.tools.restrict({ allow: ['read', 'notebook_edit'] })
    agent.ctx.systemPrompt.context({ name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'), required: true, text: 'Work in the notebook directory.' })
  })
}
