/// <reference types="node" />
/** A missing or no-op panel must fail after the real Forge, Gateway and Client readiness checks. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { act, fireEvent, waitFor } from '@testing-library/react'
import { expect, it } from 'vitest'
import { forgeFixture } from './forge-fixture.tsx'

it('reads a change request through the optional owner panel without a pre-mounted Forge Remote', async () => {
  const f = await forgeFixture()
  expect(await readFile(f.calls, 'utf8')).toBe('')
  expect(f.host.forge.providers().map(provider => provider.id)).toEqual(['github', 'gitlab'])
  expect(f.host.get('worktrees')).toBeDefined()
  const signal = new AbortController().signal
  const pr = await f.host.forge.read(f.agent, 'https://github.com/o/r/pull/7', signal)
  expect(pr).toMatchObject({ title: 'PR fixture', head: '1111111111111111111111111111111111111111',
    checks: [{ name: 'unit', state: 'success' }], discussions: [{ body: '<script>untrusted-review</script>' }] })
  expect(pr.diff).toContain('+after')
  const mr = await f.host.forge.read(f.agent, 'https://gitlab.com/g/r/-/merge_requests/8', signal)
  expect(mr).toMatchObject({ title: 'MR fixture', checks: [{ state: 'success' }], discussions: [{ body: 'MR discussion' }] })
  expect(mr.diff).toContain('+after')
  const local = await f.host.forge.local(f.agent, signal)
  expect(local.branch).toBe('main')
  expect(local.diff).toContain('+after')
  await expect(f.host.forge.write(f.agent, pr.ref, { kind: 'comment', expectedHead: pr.head, body: 'Not posted' }, signal))
    .rejects.toMatchObject({ code: 'FORGE_WRITE_DISABLED' })
  const accessStream = await f.host.typertGateway.stream({ peer: f.peer, namespace: 'remoteAccess', method: 'follow', args: {}, signal })
  const access = accessStream[Symbol.asyncIterator]()
  try { await expect(access.next()).resolves.toMatchObject({ done: false, value: { type: 'baseline', owner: true } }) }
  finally { await access.return?.() }
  await expect.poll(() => f.client.remote.$host.home).toBe(f.root)
  await expect.poll(() => f.client.remoteAccess.source('global', '', 'forgePanel/read').getSnapshot()).toBe(true)
  expect(f.client.get('locale')).toBeDefined()
  expect(f.client.get('resources')).toBeDefined()
  await f.mount()
  expect(f.view.getByRole('heading', { name: 'Forge fixture' })).toBeDefined()
  expect(f.client.get('remote.forgePanel')).toBeUndefined()
  const baselineCalls = await readFile(f.calls, 'utf8')

  await f.addFeature(f.host, '../src/index.ts', 'forge-panel-host')
  await expect(f.host.typertGateway.invoke({ peer: f.peer, namespace: 'forgePanel', method: 'read',
    args: { sessionId: f.agent.id, url: 'https://github.com/o/r/pull/7' }, signal }))
    .resolves.toMatchObject({ title: 'PR fixture', checks: [{ name: 'unit', state: 'success' }] })
  const clientFeature = await f.addFeature(f.client, '../src/client/index.ts', 'forge-panel-client')
  await waitFor(() => { expect(f.client.get('remote.forgePanel')).toBeDefined() })
  const beforeOpen = await readFile(f.calls, 'utf8')
  expect(beforeOpen.length).toBeGreaterThan(baselineCalls.length)
  await act(async () => { fireEvent.click(f.view.getByRole('button', { name: 'Code review' })) })
  expect(await readFile(f.calls, 'utf8')).toBe(beforeOpen)
  fireEvent.change(f.view.getByRole('textbox', { name: 'Change request URL' }), { target: { value: 'https://github.com/o/r/pull/7' } })
  await act(async () => { fireEvent.click(f.view.getByRole('button', { name: 'Read change request' })) })
  await waitFor(() => { expect(f.view.getByText('PR fixture')).toBeDefined() }, { timeout: 30_000 })
  expect(f.view.getByText('unit')).toBeDefined()
  expect(f.view.getByText('<script>untrusted-review</script>')).toBeDefined()
  expect(f.container.querySelector('script')).toBeNull()
  expect(f.container.textContent).toContain('+after')
  expect(f.container.textContent).toContain('GitHub and GitLab review writes are not supported by the installed providers.')
  expect(await readFile(join(f.repository, 'tracked.txt'), 'utf8')).toBe('after\n')
  if (clientFeature?.fiber === undefined) throw new Error('Forge Client must have an owned Loader fiber')
  const featureFiber = clientFeature.fiber
  await act(async () => {
    const firstPromise = featureFiber.dispose()
    f.client.loader.remove(clientFeature.id)
    await firstPromise
  })
  expect(f.client.get('remote.forgePanel')).toBeUndefined()
  expect(f.view.queryByRole('button', { name: 'Code review' })).toBeNull()
}, 60_000)
