import { expect, it } from 'vitest'
import { openMemoryHost } from './harness.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap { memoryGuest: { readonly kind: 'memoryGuest' } }
}

it('admits only the authenticated owner and validates project membership on every operation', async () => {
  const { ctx, owner, project, caller } = await openMemoryHost()
  const atlas = await project('atlas')
  const press = await project('press')
  const note = await owner.propose(atlas, 'Use a violet label.', 'Proof sheet')
  const guest = caller({ kind: 'memoryGuest' })
  for (const api of [guest, ctx.projectMemory]) {
    for (const call of [() => api.list(atlas), () => api.search(atlas, 'violet'), () => api.propose(atlas, 'x', 'y'),
      () => api.approve(atlas, note.id, 1), () => api.correct(atlas, note.id, 1, 'x', 'y'), () => api.erase(atlas, note.id, 1)]) {
      await expect(Promise.resolve().then(async () => await call())).rejects.toMatchObject({ code: 'project-memory/owner' })
    }
  }
  for (const call of [() => owner.approve(press, note.id, 1), () => owner.correct(press, note.id, 1, 'x', 'y'), () => owner.erase(press, note.id, 1)]) {
    await expect(Promise.resolve().then(async () => await call())).rejects.toMatchObject({ code: 'project-memory/missing' })
  }
  await owner.approve(atlas, note.id, 1)
  expect(owner.search(press, 'violet')).toEqual([])
  expect(owner.list(press)).toEqual([])
  await ctx.workspaceRegistry.delete(atlas)
  await expect(owner.propose(atlas, 'x', 'y')).rejects.toMatchObject({ code: 'project-memory/workspace' })
  expect(() => owner.list(atlas)).toThrow(expect.objectContaining({ code: 'project-memory/workspace' }))
})
