/** The configured SDK backend owns its child profile; Creator must not request an unsupported preset. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import type { ActionCardId } from '@deepseek-ai/dsh-client-ui-action-cards/types'
import { actionFixture } from './host-fixture.ts'

it('creates through the real SDK child profile and restores its real dependency without another model run', async () => {
  const { ctx, agent, home } = await actionFixture(true)
  expect(ctx.subagents.getCapabilities('dsh-sdk')).toMatchObject({ execution: 'one-shot', agentPreset: false })
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'create_personalized_page', title: 'SDK page',
      brief: 'Create with the configured child profile', details: { slot: 'page' } }) + '\n```',
  }] })
  agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const cardId = message.id as ActionCardId
  expect(await ctx.actionCards.act(agent, cardId, 'create')).toEqual({ status: 'accepted' })
  await expect.poll(() => ctx.actionCards.view(agent.session).decisions[cardId]?.phase, { timeout: 45000 }).toBe('installed')
  const name = ctx.actionCards.view(agent.session).decisions[cardId]?.data?.['name']
  expect(typeof name).toBe('string')
  expect((await ctx.pluginManager.listBundles()).find(bundle => bundle.name === name)).toMatchObject({ installed: true, enabled: true })
  expect(await ctx.actionCards.act(agent, cardId, 'undo')).toMatchObject({ status: 'settled', decision: { phase: 'removed' } })
  expect(await ctx.actionCards.act(agent, cardId, 'restore')).toMatchObject({ status: 'settled', decision: { phase: 'installed' } })
  expect((await readFile(join(home, 'sdk-creator-runs'), 'utf8')).trim().split('\n')).toEqual([name])
}, 60000)
