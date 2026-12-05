/** The normal IDE store owns the single commit point for all previewed drafts. */
import { expect, it } from 'vitest'
import { createIdeStore } from '../../../../packages/client/ui-editor/src/client/store.ts'
import type { LanguageDraftTransaction } from '../../../../packages/client/ui-editor/src/client/auxiliary/LanguageTools/drafts.ts'

function fixture() {
  const ide = createIdeStore().create()
  const a = '/w/a.ts', b = '/w/b.ts'
  ide.actions.rooted('/w', 'test-session')
  ide.actions.opened(a, 'a.ts')
  ide.actions.fileRead({ path: a, name: 'a.ts', status: 'ready', disk: 'disk', baseline: 'disk', draft: 'old', version: 'v1', diskVersion: 'v1', saving: false })
  const revision = ide.getSnapshot().files[a]!.editRevision!
  const transaction: LanguageDraftTransaction = { root: '/w', source: a, guards: [{ path: a, text: 'old', version: 'v1', revision }],
    files: [{ path: b, text: 'closed', version: 'v2', revision: null, after: 'new B' },
      { path: a, text: 'old', version: 'v1', revision, after: 'new A' }] }
  return { ide, a, b, transaction }
}
it('publishes both drafts together, including the closed file as a ready tab', () => {
  const { ide, a, b, transaction } = fixture()
  ide.actions.languageEdited(transaction)
  expect(ide.getSnapshot().files[a]).toMatchObject({ draft: 'new A', disk: 'disk', baseline: 'disk' })
  expect(ide.getSnapshot().files[b]).toMatchObject({ draft: 'new B', disk: 'closed', baseline: 'closed', diskVersion: 'v2' })
  expect(ide.getSnapshot().tabs).toEqual([a, b]); expect(ide.getSnapshot().active).toBe(a)
})
it.each(['new typing', 'ABA typing', 'tab reopened', 'external version', 'new dirty buffer', 'new workspace'] as const)('rejects %s without opening or touching a sibling tab', mode => {
  const { ide, a, b, transaction } = fixture()
  if (mode === 'new typing' || mode === 'ABA typing') ide.actions.edited(a, 'typed')
  if (mode === 'ABA typing') ide.actions.edited(a, 'old')
  if (mode === 'tab reopened') { const file = ide.getSnapshot().files[a]!; ide.actions.closed(a); ide.actions.opened(a, file.name); ide.actions.fileRead(file) }
  if (mode === 'external version') ide.actions.disk(a, 'external', 'v3')
  if (mode === 'new dirty buffer') {
    const c = '/w/other.ts'
    ide.actions.opened(c, 'other.ts')
    ide.actions.fileRead({path:c,name:'other.ts',status:'ready',disk:'old',baseline:'old',draft:'new',version:'v3',diskVersion:'v3',saving:false})
    ide.actions.opened(a, 'a.ts')
  }
  if (mode === 'new workspace') ide.actions.rooted('/else', 'test-session')
  const before = ide.getSnapshot()
  expect(() => ide.actions.languageEdited(transaction)).toThrow()
  expect(ide.getSnapshot()).toBe(before); expect(ide.getSnapshot().files[b]).toBeUndefined()
})
