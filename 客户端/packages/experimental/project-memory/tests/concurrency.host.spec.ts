import { expect, it } from 'vitest'
import { openMemoryHost } from './harness.ts'

it('rejects concurrent review actions against the same displayed revision', async () => {
  const { owner, project } = await openMemoryHost()
  const ws = await project('press')
  const note = await owner.propose(ws, 'Use blue paper.', 'Studio proof')
  const changed = owner.correct(ws, note.id, note.revision, 'Use white paper.', 'Reviewed proof')
  const stale = owner.approve(ws, note.id, note.revision)
  const erased = owner.erase(ws, note.id, note.revision)
  expect(await Promise.allSettled([changed, stale, erased])).toMatchObject([
    { status: 'fulfilled' }, { status: 'rejected', reason: { code: 'project-memory/stale' } },
    { status: 'rejected', reason: { code: 'project-memory/stale' } },
  ])
  expect(owner.search(ws, 'paper')).toEqual([])
  const approved = await owner.approve(ws, note.id, 2)
  await expect(owner.approve(ws, note.id, approved.revision)).rejects.toMatchObject({ code: 'project-memory/stale' })
})
