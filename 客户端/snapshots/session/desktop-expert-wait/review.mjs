/** Hold a synthetic expert alongside the baseline check until the parent has reported progress. */
import { createSummonDispatcher } from '../../../apps/desktop/bundled-plugins/bailan-expert-orchestrator/lib/summon-job.js'

export const name = 'desktop-expert-review'
export const inject = ['tools', 'jobs', 'systemPrompt']

/** @param {import('@deepseek-ai/cordis').Context} ctx - Headless profile with real PTC and job delivery. */
export function apply(ctx) {
  // The model is scripted. Shell-specific SDK prose and the temporary workspace are outside this scenario.
  ctx.systemPrompt.section({ name: 'desktop-expert-review', order: 0, complete: true,
    text: 'Check the baseline and collect the expert review in the same turn.' })
  ctx.on('agent/created', ({ agent }) => {
    agent.ctx.systemPrompt.context({
      name: 'working-directory:current', order: ctx.systemPrompt.getContextOrder('WORKING_DIRECTORY'),
      required: true, text: 'The review uses an isolated workspace.',
    })
  })
  const dispatch = createSummonDispatcher(ctx)
  const review = Promise.withResolvers()
  let owner
  ctx.on('tools/execute', (exec, next) => {
    if (exec.name === 'template_echo' && exec.parent && !owner) {
      owner = exec.agent.session
      dispatch(exec, 'Baseline review', () => review.promise)
    }
    return next()
  })
  ctx.on('session/event', (session, event) => {
    if (session === owner && event.type === 'step/end' && event.data.turn === 1 && event.data.step === 2) {
      setImmediate(() => review.resolve('Baseline reviewed.'))
    }
  })
  ctx.effect(() => () => review.resolve('Fixture disposed.'))
}
