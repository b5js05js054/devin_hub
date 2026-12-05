/** Pin all target documents before returning a versioned IDE edit preview. */
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import type { LspEditResult } from '@deepseek-ai/dsh-lsp'
import { RemoteError } from '@deepseek-ai/dsh-typert-protocol'
import { resultFits, sourceCode, workspaceFile, workspaceRoot } from '../access.ts'
import type { HostConfig } from '../config.ts'
import type { IdeEditBase, IdeEditBuffer, IdeEditChoice, IdeEditReplacement, IdeEditRequest, IdeEditResult } from './types.ts'
import { conflict, offsets } from './ranges.ts'
import { workspaceUriPath } from './uri.ts'

function tooLarge(limit: number): never {
  throw new RemoteError('ide-host/too-large', 'This editor request exceeds the configured limit.', { limit })
}
function bad(message: string): never { throw new RemoteError('gateway/bad-request', message, {}) }
function ensureText(text: string): void {
  if (text.includes('\0') || !text.isWellFormed()) bad('Editor documents require valid Unicode text.')
}

/** Read and validate complete candidate edits without changing workspace files.
 * @param ctx - configured Host services.
 * @param config - existing language time, count and payload bounds.
 * @param scope - Session workspace resolved by the gateway.
 * @param request - current working documents and explicit editor gesture.
 * @param signal - cancellation for the entire read and query.
 * @returns the preimages and complete choices required for review.
 */
export async function queryIdeEdit(ctx: Context, config: HostConfig, scope: WorkspaceFileScope, request: IdeEditRequest, signal: AbortSignal): Promise<IdeEditResult> {
  const lsp = ctx.get('lsp')
  if (!lsp) throw new RemoteError('ide-language/unavailable', 'No language provider is configured.', { sourceCode: 'LSP_UNAVAILABLE' })
  const files = ctx.get('workspaceFiles')
  if (!files) throw new RemoteError('ide-host/io', 'The workspace file service is unavailable.', { sourceCode: 'WORKSPACE_FILES_UNAVAILABLE' })
  const limit = config.languageMaxResultBytes
  if (!resultFits(request, limit) || request.documents.length > config.languageMaxResults) tooLarge(limit)
  const root = await workspaceRoot(ctx, scope, signal)
  const documents = new Map<string, IdeEditBase>()
  const buffers = new Map<string, IdeEditBuffer>()
  const filePath = ctx.fs.processPath(await workspaceFile(ctx, root, request.path, signal))
  for (const doc of request.documents) {
    ensureText(doc.text)
    const path = ctx.fs.processPath(await workspaceFile(ctx, root, doc.path, signal))
    if (buffers.has(path) || !Number.isSafeInteger(doc.revision) || doc.revision < 0 || doc.revision > 2147483647) bad('Invalid editor revision or duplicate document.')
    if ((await files.stat(scope, path, signal)).version !== doc.version) conflict(path)
    buffers.set(path, { ...doc, path })
    documents.set(path, { ...doc })
  }
  const source = buffers.get(filePath)
  if (!source) return bad('Open the current document before requesting language edits.')
  const index = offsets(source.path, source.text)
  const operation = request.operation
  if (operation.kind === 'codeActions') {
    if (index(operation.range.start) > index(operation.range.end)) conflict(source.path)
  } else {
    index(operation.position)
    if (operation.kind === 'rename' && (!operation.newName.trim() || /[\r\n\0]/u.test(operation.newName))) bad('A non-empty symbol name is required.')
  }
  const propose = async (): Promise<LspEditResult> => {
    try { return await lsp.edit({ workspaceRoot: root.path, filePath, documents: [...buffers.values()], operation }, signal) }
    catch (cause: unknown) {
      signal.throwIfAborted()
      const code = sourceCode(cause)
      if (code === 'LSP_UNAVAILABLE') throw new RemoteError('ide-language/unavailable', 'No configured provider handles this file.', { sourceCode: code })
      if (code === 'LSP_UNSUPPORTED_OPERATION') throw new RemoteError('ide-language/unsupported', 'The server does not offer an applicable text edit.', {})
      if (code === 'LSP_STALE_DOCUMENT') return conflict(source.path)
      if (code === 'LSP_TOO_LARGE') return tooLarge(limit)
      throw new RemoteError('ide-language/failed', 'The language server could not produce an edit.', { sourceCode: code }, { cause })
    }
  }
  const paths = new Map<string, string>()
  const resolveUri = async (uri: string): Promise<string> => {
    const known = paths.get(uri)
    if (known) return known
    const relative = workspaceUriPath(ctx, root, uri)
    if (!relative) throw new RemoteError('ide-host/outside-workspace', 'A proposed change is outside the workspace.', { path: uri })
    const absolute = ctx.fs.processPath(await workspaceFile(ctx, root, relative, signal))
    paths.set(uri, absolute)
    return absolute
  }
  const discover = (raw: LspEditResult) => raw.choices.slice(0, config.languageMaxResults)
  let result = await propose()
  let discovered = false
  let snapshotBytes = Buffer.byteLength(JSON.stringify(request))
  // A closed file has no pinned preimage on the first pass. Ask the server again against the captured files.
  for (const choice of discover(result)) {
    for (const change of choice.changes) {
      const path = await resolveUri(change.uri)
      if (buffers.has(path)) continue
      if (buffers.size >= config.languageMaxResults) tooLarge(config.languageMaxResults)
      const stat = await files.stat(scope, path, signal)
      if ((stat.bytes ?? 0) > limit - snapshotBytes) tooLarge(limit)
      const raw = await files.readBytes(scope, path, {}, signal)
      if (raw.version !== stat.version) conflict(path)
      snapshotBytes += raw.data.byteLength
      if (snapshotBytes > limit) tooLarge(limit)
      let text: string
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw.data) }
      catch { return bad('Only UTF-8 text documents can be edited.') }
      ensureText(text)
      documents.set(path, { path, text, version: raw.version, revision: null })
      buffers.set(path, { path, text, version: raw.version, revision: 1 })
      discovered = true
    }
  }
  if (discovered) result = await propose()
  for (const [path, doc] of buffers) if ((await files.stat(scope, path, signal)).version !== doc.version) conflict(path)
  const used = new Map<string, IdeEditBase>()
  const choices: IdeEditChoice[] = []
  const incomplete = result.incomplete || result.choices.length > config.languageMaxResults
  const indexes = new Map<string, ReturnType<typeof offsets>>()
  for (const choice of discover(result)) {
    const editsByFile: { path: string; edits: IdeEditReplacement[] }[] = []
    const seen = new Set<string>()
    for (const change of choice.changes) {
      const path = await resolveUri(change.uri)
      const base = documents.get(path), buffer = buffers.get(path)
      if (!base || !buffer || seen.has(path) || change.version !== buffer.revision) return conflict(path)
      seen.add(path)
      const indexOf = indexes.get(path) ?? offsets(base.path, base.text)
      indexes.set(path, indexOf)
      const edits = change.edits.map(({range, newText}) => {
        ensureText(newText)
        return { range, newText, start: indexOf(range.start), end: indexOf(range.end) }
      }).sort((a, b) => a.start - b.start || a.end - b.end)
      let end = -1
      for (const edit of edits) {
        if (edit.start < end || edit.end < edit.start) return conflict(path)
        end = edit.end
      }
      if (edits.length) { editsByFile.push({ path: base.path, edits }); used.set(base.path, base) }
    }
    if (editsByFile.length) choices.push({ title: choice.title, files: editsByFile })
  }
  const output = { documents: [...used.values()], choices, incomplete }
  if (!resultFits(output, limit)) tooLarge(limit)
  return output
}
