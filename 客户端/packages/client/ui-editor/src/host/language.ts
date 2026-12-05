/** IDE navigation queries and versioned buffer edits through the configured LSP registry. */
import type { Context } from '@deepseek-ai/cordis'
import type { WorkspaceFileScope } from '@deepseek-ai/dsh-api-workspace-files'
import type { LspQueryResult } from '@deepseek-ai/dsh-lsp'
import { Remote, RemoteError, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { HostConfig } from './config.ts'
import { queryIdeEdit } from './language-edit/query.ts'
import { workspaceUriPath } from './language-edit/uri.ts'
import type { IdeEditRequest, IdeEditResult } from './language-edit/types.ts'
import type { IdeLanguageDiagnostics, IdeLanguageLocations, IdeLanguagePosition } from './types.ts'
import { HostOperations, resultFits, sourceCode, workspaceFile, workspaceRoot } from './access.ts'
import type { WorkspaceRoot } from './access.ts'

/** Session-scoped language queries and edit previews. */
export class IdeLanguage extends TypertRemoteService {
  static inject = ['fs']
  private readonly operations: HostOperations

  constructor(ctx: Context, private readonly config: HostConfig) {
    super(ctx, 'ideLanguage')
    this.operations = new HostOperations(ctx)
  }

  /** Request edit candidates against working buffers in this Session workspace.
   * @param workspaceFileScope - header-resolved Session workspace.
   * @param request - explicit gesture and versioned editor snapshots.
   * @param signal - caller cancellation.
   * @returns complete candidates with preview preimages.
   */
  @Remote
  edit(workspaceFileScope: WorkspaceFileScope, request: IdeEditRequest, signal: AbortSignal): Promise<IdeEditResult> {
    return this.operations.run(signal, this.config.languageTimeoutMs, active => queryIdeEdit(this.ctx, this.config, workspaceFileScope, request, active))
  }

  /** Find definitions using the provider's zero-based UTF-16 coordinates.
   * @param workspaceFileScope - trusted workspace lookup, never an arbitrary root.
   * @param path - regular saved workspace file.
   * @param position - zero-based UTF-16 cursor position.
   * @param signal - carrier cancellation.
   * @returns bounded canonical workspace locations; omitted external locations set truncated.
   */
  @Remote
  definition(workspaceFileScope: WorkspaceFileScope, path: string, position: IdeLanguagePosition, signal: AbortSignal): Promise<IdeLanguageLocations> {
    return this.locations(workspaceFileScope, path, position, 'goToDefinition', signal)
  }

  /** Find references, including declarations as required by the existing LSP service.
   * @param workspaceFileScope - trusted workspace lookup.
   * @param path - regular saved workspace file.
   * @param position - zero-based UTF-16 cursor position.
   * @param signal - carrier cancellation.
   * @returns bounded workspace-only locations; no unsaved buffer text is sent.
   */
  @Remote
  references(workspaceFileScope: WorkspaceFileScope, path: string, position: IdeLanguagePosition, signal: AbortSignal): Promise<IdeLanguageLocations> {
    return this.locations(workspaceFileScope, path, position, 'findReferences', signal)
  }

  /** Query diagnostics for the saved file, not the editor's unsaved buffer.
   * @param workspaceFileScope - trusted workspace lookup.
   * @param path - regular saved workspace file.
   * @param signal - carrier cancellation.
   * @returns bounded diagnostics retaining provider severity, message, code, source and range.
   */
  @Remote
  diagnostics(workspaceFileScope: WorkspaceFileScope, path: string, signal: AbortSignal): Promise<IdeLanguageDiagnostics> {
    return this.operations.run(signal, this.config.languageTimeoutMs, async (signal) => {
      const root = await workspaceRoot(this.ctx, workspaceFileScope, signal)
      const result = await this.query(root, path, { line: 0, character: 0 }, 'diagnostics', signal)
      if (result.kind !== 'diagnostics') throw invalidResult()
      const output: { diagnostics: typeof result.diagnostics[number][]; truncated: boolean } = { diagnostics: [], truncated: false }
      this.assertEmptyFits(output)
      for (const diagnostic of result.diagnostics) {
        if (output.diagnostics.length >= this.config.languageMaxResults
          || !resultFits({ diagnostics: [...output.diagnostics, diagnostic], truncated: false }, this.config.languageMaxResultBytes)) {
          output.truncated = true
          continue
        }
        output.diagnostics.push(diagnostic)
      }
      return output
    })
  }

  private locations(scope: WorkspaceFileScope, path: string, position: IdeLanguagePosition, operation: 'goToDefinition' | 'findReferences', signal: AbortSignal): Promise<IdeLanguageLocations> {
    return this.operations.run(signal, this.config.languageTimeoutMs, async (signal) => {
      if (!Number.isSafeInteger(position.line) || position.line < 0 || !Number.isSafeInteger(position.character) || position.character < 0) {
        throw new RemoteError('gateway/bad-request', 'Position must use non-negative zero-based UTF-16 integers.', {})
      }
      const root = await workspaceRoot(this.ctx, scope, signal)
      const result = await this.query(root, path, position, operation, signal)
      if (result.kind !== 'locations') throw invalidResult()
      const output: { locations: Array<IdeLanguageLocations['locations'][number]>; truncated: boolean } = { locations: [], truncated: false }
      this.assertEmptyFits(output)
      for (const location of result.locations) {
        signal.throwIfAborted()
        if (output.locations.length >= this.config.languageMaxResults) { output.truncated = true; continue }
        const relative = workspaceUriPath(this.ctx, root, location.uri)
        if (relative === undefined) { output.truncated = true; continue }
        let absolutePath: string
        try {
          const target = await workspaceFile(this.ctx, root, relative, signal)
          absolutePath = this.ctx.fs.processPath(target)
        } catch (error: unknown) {
          const code = sourceCode(error)
          if (['ide-host/outside-workspace', 'ide-host/not-file', 'ide-host/not-found'].includes(code)) {
            output.truncated = true
            continue
          }
          throw error
        }
        const item = { absolutePath, range: location.range }
        if (!resultFits({ locations: [...output.locations, item], truncated: false }, this.config.languageMaxResultBytes)) { output.truncated = true; continue }
        output.locations.push(item)
      }
      return output
    })
  }

  private assertEmptyFits(result: object): void {
    if (!resultFits(result, this.config.languageMaxResultBytes)) {
      throw new RemoteError('ide-host/too-large', 'Language result metadata exceeds the configured limit.', { limit: this.config.languageMaxResultBytes })
    }
  }

  private async query(root: WorkspaceRoot, path: string, position: IdeLanguagePosition, operation: 'goToDefinition' | 'findReferences' | 'diagnostics', signal: AbortSignal): Promise<LspQueryResult> {
    const target = await workspaceFile(this.ctx, root, path, signal)
    const lsp = this.ctx.get('lsp')
    if (lsp === undefined) throw new RemoteError('ide-language/unavailable', 'No language provider is available for this saved file.', { sourceCode: 'LSP_UNAVAILABLE' })
    try {
      return await lsp.query({ operation, filePath: this.ctx.fs.processPath(target), position, workspaceRoot: root.path }, signal)
    } catch (cause: unknown) {
      if (signal.aborted) throw cause
      const code = sourceCode(cause)
      if (code === 'LSP_UNAVAILABLE') throw new RemoteError('ide-language/unavailable', 'No language provider is available for this saved file.', { sourceCode: code }, { cause })
      throw new RemoteError('ide-language/failed', 'The language provider could not complete the saved-file query.', { sourceCode: code }, { cause })
    }
  }
}

function invalidResult(): RemoteError<'ide-language/failed'> {
  return new RemoteError('ide-language/failed', 'The language provider returned an unexpected result kind.', { sourceCode: 'LSP_INVALID_RESULT' })
}
