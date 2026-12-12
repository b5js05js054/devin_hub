/** Official recommendation buttons mutate only after a user gesture through the real Host kind. */
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { act, cleanup, fireEvent, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { readProfileManifest } from '@deepseek-ai/dsh-app-boot'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import { actionFixture } from '../../ui-creation-recommendations/tests/host-fixture.ts'
import { cardUi } from '../../ui-creation-recommendations/tests/card-ui-fixture.tsx'

afterEach(cleanup)
it('enables a real offered bundle on click and removes its controls on Loader disposal', async () => {
  const host = await actionFixture()
  const name = '@deepseek-ai/dsh-experimental-session-search'
  const bundle = join(host.home, 'node_modules', name)
  await mkdir(bundle, { recursive: true })
  await writeFile(join(host.home, 'package.json'), JSON.stringify({ name: 'installation', dependencies: { [name]: '1.0.0' } }))
  await writeFile(join(bundle, 'package.json'), JSON.stringify({ name, version: '1.0.0', dsh: { bundle: { patch: './cordis.patch.yml' } } }))
  await writeFile(join(bundle, 'cordis.patch.yml'), '[]')
  const message = createAssistantMessage({ source: { provider: 'test', model: 'test' }, content: [{ type: 'text',
    text: '```action-card\n' + JSON.stringify({ action: 'enable_official_plugin', title: 'Optional search',
      brief: 'Enable only on click', details: { name } }) + '\n```',
  }] })
  host.agent.session.append('assistant/message', { turn: 0, step: 0, message }, { surfaceOp: 'append' })
  const { ctx, results } = await cardUi(host)
  expect(readProfileManifest('test', host.dir).dsh?.profile?.bundles).toEqual([])
  fireEvent.click(await screen.findByRole('button', { name: 'Enable plugin' }))
  await expect.poll(() => results[0]).toMatchObject({ status: 'settled', decision: { phase: 'enabled' } })
  expect(await screen.findByRole('status')).toHaveProperty('textContent', 'Enabled after restart')
  expect(readProfileManifest('test', host.dir).dsh?.profile?.bundles).toContain(name)
  await act(async () => { ctx.locale.setLocale('zh') })
  expect(screen.getByRole('status').textContent).toBe('重启后启用')
  const entry = [...ctx.loader.entries()].find(entry => entry.options.name === 'cordis:recommendations')
  await act(async () => { await entry?.fiber?.dispose() })
  expect(screen.queryByRole('status')).toBeNull()
})
