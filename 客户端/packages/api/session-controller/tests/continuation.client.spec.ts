/** Session prompt serialization against its generated Remote face. */
import { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { expect, it, vi } from 'vitest'
import type { ISession } from '../src/client/contract/session.ts'
import type { SessionRemotes } from '../src/client/sessions/remotes.ts'
import { Session } from '../src/client/sessions/session.ts'
import type { SessionRemote } from '../src/client/transport.ts'

it('forwards the failed turn sequence only for an explicit ordinary Session continuation', async () => {
  const sessionId = SessionId('session')
  const prompt = vi.fn<SessionRemote['prompt']>().mockResolvedValue({ ok: true, value: { accepted: true } })
  const subagentPrompt = vi.fn<SessionRemotes['subagents']['prompt']>()
  const sessionRemote: Partial<SessionRemote> = { prompt }
  const remotes: SessionRemotes = {
    session: sessionRemote as SessionRemote,
    $stream: () => { throw new Error('unused in prompt tests') },
    commands: { execute: () => { throw new Error('unused in prompt tests') } },
    subagents: {
      prompt: subagentPrompt,
      interruptByParent: () => { throw new Error('unused in prompt tests') },
    },
  }
  const session: ISession = new Session(sessionId, remotes)
  const content = [{ type: 'text' as const, text: 'normal prompt' }]
  await expect(session.prompt(content, 'queue')).resolves.toMatchObject({ ok: true })
  await expect(session.prompt([], 'queue', undefined, undefined, SessionSeq(17))).resolves.toMatchObject({ ok: true })

  expect(prompt.mock.calls[0]?.[0]).toMatchObject({ sessionId, mode: 'queue', content })
  expect(prompt.mock.calls[0]?.[0]).not.toHaveProperty('continueFromSeq')
  expect(prompt.mock.calls[1]?.[0]).toMatchObject({ sessionId, mode: 'queue', content: [], continueFromSeq: 17 })

  const child: ISession = new Session(sessionId, remotes, {
    address: { parentSessionId: SessionId('parent'), childSessionId: sessionId, mode: 'continuable' },
  })
  await expect(child.prompt([], 'queue', undefined, undefined, SessionSeq(17)))
    .resolves.toMatchObject({ ok: false, error: { code: 'subagent/not-resumable' } })
  expect(subagentPrompt).not.toHaveBeenCalled()
})
