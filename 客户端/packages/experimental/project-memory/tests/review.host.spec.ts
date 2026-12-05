import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openMemoryHost } from './harness.ts'

it('keeps a local proposal with its source and first version in the project review list', async () => {
  const { owner, project } = await openMemoryHost()
  const id = await project('atlas')
  expect(owner, 'project memory is composed').toBeDefined()
  const row = await owner.propose(id, 'Check the print proof.', 'Press checklist §4')
  expect(owner.list(id)).toEqual([{
    id: row.id, revision: 1,
    versions: [{ version: 1, approved: false, source: 'Press checklist §4', text: 'Check the print proof.' }],
  }])
})

it('recalls only the last explicitly approved text and citation until deletion erases every version', async () => {
  const { owner, project, root, fiber, mount, caller } = await openMemoryHost()
  const workspace = await project('atlas')
  const note = await owner.propose(workspace, 'Use blue proof paper.', 'Studio guide')
  expect(owner.search(workspace, 'proof')).toEqual([])
  const approved = await owner.approve(workspace, note.id, note.revision)
  const oldHit = { id: note.id, version: 1, text: 'Use blue proof paper.', source: 'Studio guide' }
  expect(owner.search(workspace, 'Proof')).toEqual([oldHit])
  const correction = await owner.correct(workspace, note.id, approved.revision, 'Use white proof paper.', 'Revision memo')
  expect(owner.search(workspace, 'paper')).toEqual([oldHit])
  expect(owner.search(workspace, 'white')).toEqual([])
  const final = await owner.approve(workspace, note.id, correction.revision)
  expect(final.versions).toEqual([
    { version: 1, approved: true, text: oldHit.text, source: oldHit.source },
    { version: 2, approved: true, text: 'Use white proof paper.', source: 'Revision memo' },
  ])
  await fiber.dispose()
  await mount()
  const reopened = caller({ kind: 'owner' })
  expect(reopened.search(workspace, 'blue')).toEqual([])
  expect(reopened.search(workspace, 'memo')).toEqual([{ id: note.id, version: 2, text: final.versions[1]!.text, source: 'Revision memo' }])
  await reopened.erase(workspace, note.id, final.revision)
  expect(reopened.search(workspace, 'paper')).toEqual([])
  expect(reopened.list(workspace)).toEqual([])
  const disk = await readFile(join(root, 'project_memory.json'), 'utf8')
  expect(disk).not.toMatch(/blue proof|white proof|Revision memo|Studio guide/)
})
