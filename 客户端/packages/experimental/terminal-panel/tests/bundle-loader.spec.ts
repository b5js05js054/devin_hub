/** The shipped optional patch keeps shell sessions and activates visible terminals only with a controller. */
import { expect, it } from 'vitest'
import { panelFixture } from './panel-fixture.ts'

it('loads the actual optional bundle with both shell and panel backends under the isolated registry', async () => {
  const f = await panelFixture({ bundle: true })
  const registry = [...f.ctx.loader.entries()].find(entry => entry.options.id === 'optional-terminal-registry')
  const terminals = registry?.fiber?.ctx.get('terminals')
  expect(terminals?.listBackends()).toEqual(expect.arrayContaining(['shell', 'panel']))
  expect(f.ctx.get('terminals')).toBeUndefined()
  const open = await f.call('terminal_open', { type: 'panel', name: 'Actual bundle' })
  expect(open.isError, JSON.stringify(open.content)).toBe(false)
  expect(f.ctx.terminalController.list(f.agent.id)).toMatchObject([{ title: 'Actual bundle', origin: 'agent' }])
})

it('loads headless shell-only and activates panel when the controller arrives after the optional patch', async () => {
  const f = await panelFixture({ bundle: true, controller: false })
  const registry = [...f.ctx.loader.entries()].find(entry => entry.options.id === 'optional-terminal-registry')
  const terminals = registry?.fiber?.ctx.get('terminals')
  expect(terminals?.listBackends()).toEqual(['shell'])
  expect(f.processes.allocations).toEqual([])
  expect([...f.ctx.loader.entries()].filter(entry => !entry.disabled && entry.fiber === undefined).map(entry => entry.options.name)).toEqual([])
  const lateId = await f.ctx.loader.create({ id: 'late-controller', name: 'cordis:controller',
    config: { shellCandidates: [], unattendedTimeoutMs: 0 } })
  await f.ctx.loader.await()
  expect(terminals?.listBackends()).toEqual(expect.arrayContaining(['shell', 'panel']))
  expect(await f.call('terminal_open', { type: 'panel' })).toMatchObject({ isError: false })
  const lateFiber = f.ctx.loader.resolve(lateId).fiber
  if (lateFiber === undefined) throw new Error('The late controller must be active before removal')
  f.ctx.loader.remove(lateId)
  await lateFiber.dispose()
  expect(terminals?.listBackends()).toEqual(['shell'])
})
