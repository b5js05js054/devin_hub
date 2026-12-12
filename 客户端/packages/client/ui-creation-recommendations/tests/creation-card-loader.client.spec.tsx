/** Explicit Client controls drive the real admitted Creator and profile manager. */
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { actionFixture } from './host-fixture.ts'
import { cardUi } from './card-ui-fixture.tsx'

afterEach(cleanup)
it('renders Create, Undo, Restore and localized manager results without generating on mount', async () => {
  const host = await actionFixture()
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'create_personalized_page', title: 'Personal view',
      brief: 'Review before creation', details: { slot: 'page' } }) + '\n```',
  }] })
  host.agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const { ctx, results } = await cardUi(host)
  expect(screen.getByRole('heading', { name: 'Personal view' })).toBeTruthy()
  expect(host.generations()).toBe(0)
  fireEvent.click(await screen.findByRole('button', { name: 'Create page' }))
  await expect.poll(() => results[0]).toMatchObject({ status: 'accepted' })
  expect(await screen.findByRole('button', { name: 'Undo' }, { timeout: 5000 })).toBeTruthy()
  expect((await host.ctx.pluginManager.listBundles()).some(bundle => bundle.name.startsWith('@dsh-local/view-') && bundle.installed)).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Restore' }, { timeout: 5000 }))
  expect(await screen.findByRole('button', { name: 'Undo' }, { timeout: 5000 })).toBeTruthy()
  expect(host.generations()).toBe(1)
  await act(async () => { ctx.locale.setLocale('zh') })
  expect(screen.getByRole('button', { name: '撤销' })).toBeTruthy()
  const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:creation')
  await act(async () => { await entry?.fiber?.dispose() })
  expect(screen.queryByRole('button', { name: '撤销' })).toBeNull()
})
