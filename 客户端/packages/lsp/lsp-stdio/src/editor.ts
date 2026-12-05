/** Convert the language server's edit results into complete text-only proposals. */
import { LspError, type LspDocumentEdits, type LspEditOperation, type LspEditResult, type LspPosition, type LspTextEdit } from '@deepseek-ai/dsh-lsp'

/** One canonical document opened on the wire for this request. */
export interface SynchronizedDocument {
  readonly uri: string
  readonly languageId: string
  readonly version: number
  readonly text: string
}

type Request = (method: string, params: object) => Promise<unknown>
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function malformed(): never { throw new LspError('Malformed language-server edit.', 'LSP_MALFORMED_RESPONSE') }
function unsupported(): never { throw new LspError('This choice requires an unsupported edit or command.', 'LSP_UNSUPPORTED_OPERATION') }
function position(value: unknown): LspPosition {
  if (!record(value) || typeof value.line !== 'number' || !Number.isSafeInteger(value.line) || value.line < 0
    || typeof value.character !== 'number' || !Number.isSafeInteger(value.character) || value.character < 0) return malformed()
  return { line: value.line, character: value.character }
}
function edits(value: unknown): LspTextEdit[] {
  if (!Array.isArray(value)) return malformed()
  return value.map((edit: unknown) => {
    if (!record(edit) || typeof edit.newText !== 'string' || !record(edit.range)) return malformed()
    if ('annotationId' in edit) return unsupported()
    return { range: { start: position(edit.range.start), end: position(edit.range.end) }, newText: edit.newText }
  })
}
// vscode-uri encodes a Windows drive as c%3A. Preserve the case of every path segment after it.
function fileKey(uri: string): string {
  return uri.replace(/^file:\/\/\/([a-z])(?:%3a|:)(?=\/)/iu, (_drive, letter: string) => 'file:///' + letter.toUpperCase() + ':')
}
function bindVersions(changes: LspDocumentEdits[], documents: readonly SynchronizedDocument[]): LspDocumentEdits[] {
  const versions = new Map(documents.map(doc => [fileKey(doc.uri), doc]))
  return changes.map(change => {
    const doc = versions.get(fileKey(change.uri))
    if (change.version !== null && change.version !== doc?.version) throw new LspError('Language server used a different document version.', 'LSP_STALE_DOCUMENT')
    return { ...change, uri: doc?.uri ?? fileKey(change.uri), version: doc?.version ?? null }
  })
}
function workspaceEdit(value: unknown): LspDocumentEdits[] {
  if (!record(value)) return malformed()
  if (value.documentChanges !== undefined) {
    if (!Array.isArray(value.documentChanges) || value.changes !== undefined) return malformed()
    return value.documentChanges.map((change: unknown) => {
      if (!record(change)) return malformed()
      if ('kind' in change) return unsupported()
      const doc = change.textDocument
      if (!record(doc) || typeof doc.uri !== 'string' || (doc.version !== null && (typeof doc.version !== 'number' || !Number.isSafeInteger(doc.version)))) return malformed()
      return { uri: doc.uri, version: doc.version, edits: edits(change.edits) }
    })
  }
  if (value.changes === undefined) return []
  if (!record(value.changes)) return malformed()
  return Object.entries(value.changes).map(([uri, changes]) => ({ uri, version: null, edits: edits(changes) }))
}

/** Query only the selected method, returning the synchronized version with any server edits.
 * @param operation - requested editor action.
 * @param uri - active file URI.
 * @param documents - synchronized buffers available to the language server.
 * @param request - cancellable request on the existing connection.
 * @returns complete choices or an explicit unsupported operation.
 */
export async function editorRequest(operation: LspEditOperation, uri: string, documents: readonly SynchronizedDocument[], request: Request): Promise<LspEditResult> {
  const textDocument = { uri }
  if (operation.kind === 'completion') {
    const raw = await request('textDocument/completion', { textDocument, position: operation.position, context: { triggerKind: 1 } })
    const items = Array.isArray(raw) ? raw : record(raw) ? raw.items : raw === null ? [] : malformed()
    if (!Array.isArray(items)) return malformed()
    const doc = documents.find(item => item.uri === uri)!
    const line = doc.text.split(/\r\n|[\r\n]/u)[operation.position.line] ?? ''
    const prefix = /[\p{ID_Continue}$]*$/u.exec(line.slice(0, operation.position.character))![0]
    const fallback = { start: { ...operation.position, character: operation.position.character - prefix.length }, end: operation.position }
    const choices = []
    let incomplete = record(raw) && raw.isIncomplete === true
    for (const item of items) {
      if (!record(item) || typeof item.label !== 'string') return malformed()
      if (item.command || item.insertTextFormat === 2 || (record(raw) && raw.itemDefaults)) { incomplete = true; continue }
      const main = item.textEdit === undefined ? { range: fallback, newText: item.insertText ?? item.label }
        : record(item.textEdit) && 'replace' in item.textEdit ? { range: item.textEdit.replace, newText: item.textEdit.newText } : item.textEdit
      const changes = [{ uri, version: doc.version, edits: [...edits([main]), ...edits(item.additionalTextEdits ?? [])] }]
      choices.push({ title: item.label, changes })
    }
    return { choices, incomplete }
  }
  if (operation.kind === 'codeActions') {
    const raw = await request('textDocument/codeAction', { textDocument, range: operation.range,
      context: { diagnostics: [], only: ['quickfix', 'refactor', 'source.organizeImports'], triggerKind: 1 } })
    if (raw === null) return { choices: [], incomplete: false }
    if (!Array.isArray(raw)) return malformed()
    const choices = []
    let incomplete = false
    for (const item of raw) {
      if (!record(item) || typeof item.title !== 'string') return malformed()
      if (!item.edit || item.command || item.disabled) { incomplete = true; continue }
      let changes
      try { changes = bindVersions(workspaceEdit(item.edit), documents) } catch (error: unknown) {
        if (!(error instanceof LspError) || error.code !== 'LSP_UNSUPPORTED_OPERATION') throw error
        incomplete = true; continue
      }
      if (changes.some(doc => doc.edits.length)) choices.push({ title: item.title, changes })
    }
    return { choices, incomplete }
  }
  const raw = await request('textDocument/rename', { textDocument, position: operation.position, newName: operation.newName })
  const changes = raw === null ? [] : bindVersions(workspaceEdit(raw), documents)
  return { choices: changes.length ? [{ title: operation.newName, changes }] : [], incomplete: false }
}
