import type { IdeState, OpenFile } from '../../store.ts'
import type { IdeSelection } from '../../ide-types.ts'
import type { IdeEditBase, IdeEditBuffer, IdeEditChoice, IdeEditResult } from '../../../host/language-edit/types.ts'

export interface LanguageDraftTransaction {
  readonly root: string
  readonly source: string
  readonly guards: readonly IdeEditBase[]
  readonly files: readonly (IdeEditBase & { readonly after: string })[]
}
export interface LanguageEditorOwner {
  readonly root: string | undefined
  readonly files: Readonly<Record<string, OpenFile>>
  readonly selection: () => IdeSelection | undefined
  readonly apply: (transaction: LanguageDraftTransaction) => void
}
/** Refuse a stale preview using the same copy for disk and editor conflicts. */
export function staleDraft(): never {
  throw Object.assign(new Error('Document changed since this request.'), { code: 'ide-language/conflict' })
}

/** Select the active document and other unsaved buffers. */
export function captureBuffers(owner: LanguageEditorOwner, source: string): IdeEditBuffer[] {
  const active = owner.files[source]
  if (!active || active.status !== 'ready' || active.image) return staleDraft()
  return Object.values(owner.files).filter(file => file.path === source || file.draft !== file.disk).map(file => {
    if (file.status !== 'ready' || file.saving || file.error || file.version !== file.diskVersion) return staleDraft()
    return { path: file.path, text: file.draft, version: file.version, revision: file.editRevision ?? 0 }
  })
}

function pathKey(path: string): string {
  return /^[a-z]:[/\\]/iu.test(path) || path.startsWith('\\\\') ? path.replaceAll('\\', '/').toLowerCase() : path
}

/** Bind discovered files to any clean tabs already open in the source snapshot. */
export function makeTransaction(owner: LanguageEditorOwner, source: string, guards: readonly IdeEditBuffer[], result: IdeEditResult, choice: IdeEditChoice): LanguageDraftTransaction {
  if (!owner.root) return staleDraft()
  const byPath = new Map(result.documents.map(doc => [doc.path, doc]))
  const open = new Map(Object.values(owner.files).map(file => [pathKey(file.path), file]))
  const files = choice.files.map(({path, edits}) => {
    const base = byPath.get(path)
    if (!base) return staleDraft()
    const file = open.get(pathKey(path))
    if (file && (file.status !== 'ready' || file.version !== base.version || file.draft !== base.text || file.error || file.saving || file.image)) return staleDraft()
    let tail = 0
    const parts: string[] = []
    for (const edit of edits) {
      parts.push(base.text.slice(tail, edit.start), edit.newText)
      tail = edit.end
    }
    parts.push(base.text.slice(tail))
    return { ...base, path: file?.path ?? base.path, revision: file ? file.editRevision ?? 0 : base.revision, after: parts.join('') }
  })
  return { root: owner.root, source, guards, files }
}

/** Validate every preimage before publishing affected tabs together in one store update. */
export function applyLanguageDrafts(state: IdeState, transaction: LanguageDraftTransaction): void {
  if (state.root !== transaction.root || state.active !== transaction.source) staleDraft()
  const open = new Map(Object.values(state.files).map(file => [pathKey(file.path), file]))
  const queried = new Set(transaction.guards.map(doc => pathKey(doc.path)))
  for (const [key, file] of open) if (file.draft !== file.disk && !queried.has(key)) staleDraft()
  for (const doc of [...transaction.guards, ...transaction.files]) {
    const file = open.get(pathKey(doc.path))
    if (doc.revision === null) { if (file) staleDraft(); continue }
    if (!file || file.path !== doc.path || file.status !== 'ready' || file.image || file.saving || file.error
      || file.version !== doc.version || file.diskVersion !== doc.version || file.draft !== doc.text || (file.editRevision ?? 0) !== doc.revision) staleDraft()
  }
  for (const doc of transaction.files) {
    state.languageRevision = (state.languageRevision ?? 0) + 1
    const editRevision = state.languageRevision
    const file = state.files[doc.path]
    if (file) state.files[doc.path] = { ...file, draft: doc.after, editRevision }
    else {
      state.tabs.push(doc.path)
      state.recentlyClosed = state.recentlyClosed.filter(path => path !== doc.path)
      state.files[doc.path] = { path: doc.path, name: doc.path.split(/[/\\]/u).at(-1)!, status: 'ready',
        draft: doc.after, baseline: doc.text, disk: doc.text, diskVersion: doc.version, version: doc.version, saving: false, editRevision }
    }
  }
}
