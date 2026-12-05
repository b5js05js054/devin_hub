/** Test-only human commands mounted by the real dsh launcher in an isolated home. */
import { setTimeout as delay } from 'node:timers/promises'
import type { Context } from '@deepseek-ai/cordis'
import { SessionId } from '@deepseek-ai/dsh-session'

export const name = 'local-acp-human-driver'
export const inject = ['agents', 'commands', 'appReady', 'appExit']

/** Run the scripted command sequence once the shipped profile is ready.
 * @param ctx - services mounted by the profile.
 */
export function apply(ctx: Context): void {
  const ready = ctx.get('appReady')!
  const exit = ctx.get('appExit')!
  ctx.effect(() => ready.onReady(() => {
    void exercise(ctx).then(() => { exit(0) }, (error: unknown) => { console.error(error); exit(1) })
  }))
}

async function exercise(ctx: Context): Promise<void> {
  const id = SessionId('acp-text-profile')
  const restore = process.env.ACP_PROFILE_RESTORE === '1'
  const parent = restore ? await ctx.agents.resume({ resumeSessionId: id })
    : await ctx.agents.create({ sessionId: id, meta: { cwd: process.cwd() } })
  try {
    const run = async (cmd: string): Promise<string> => {
      const answer = await ctx.commands.execute(parent.agent, '/review ' + cmd, [], new AbortController().signal)
      if (answer?.result.kind !== 'success') throw new Error(answer?.result.text ?? 'Review command unavailable')
      return answer.result.text ?? ''
    }
    const readiness = AbortSignal.timeout(15_000)
    while (!ctx.commands.find(parent.agent, 'review')) await delay(25, undefined, { signal: readiness })
    console.log(await run(restore ? 'resume' : 'new'))
    await run(restore ? 'send previous' : 'send pears')
    console.log(await untilStatus(run, text => text === 'Assistant: pears'))
    if (!restore) {
      await run('send review sample')
      const question = await untilStatus(run, text => text.startsWith('Approval '))
      const ticket = /^Approval ([a-f0-9-]+)\n/u.exec(question)?.[1]
      if (!ticket || !question.includes('"text":"sample"')) throw new Error('Missing review details')
      await run('allow ' + ticket)
      console.log(await untilStatus(run, text => text === 'Assistant: Reviewed sample'))
    }
    await run('disconnect')
  } finally { await parent.dispose() }
}

async function untilStatus(run: (cmd: string) => Promise<string>, accept: (text: string) => boolean): Promise<string> {
  const timeout = AbortSignal.timeout(10_000)
  for (;;) {
    const result = await run('status')
    if (accept(result)) return result
    await delay(25, undefined, { signal: timeout })
  }
}
