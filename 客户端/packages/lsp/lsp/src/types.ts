/**
 * LSP seam vocabulary: the normalized request, provider, and result contracts. Types only — the
 * {@link LspError} taxonomy and the {@link LspProviderId} brand factory are runtime and live in
 * `index.ts`. Positions and ranges are zero-based UTF-16, matching the protocol; the model-facing
 * tool owns the one-based cursor convention. The seam exposes no protocol types, process or document
 * controls, or generic JSON-RPC escape hatch.
 * @module @deepseek-ai/dsh-lsp/types
 */

import type { LspProviderId } from './brand.ts'
import type { LspEditRequest, LspEditResult } from './editor.ts'

/**
 * Read-only queries routed by source file extension. Document outlines, diagnostics and workspace
 * symbol searches ignore the cursor position.
 */
export type LspOperation = 'goToDefinition' | 'findReferences' | 'goToImplementation' | 'hover' | 'documentSymbol' | 'diagnostics' | 'workspaceSymbol' | 'incomingCalls' | 'outgoingCalls'

/** A zero-based UTF-16 cursor coordinate, matching the LSP wire convention. */
export interface LspPosition {
  /** Zero-based line. */
  readonly line: number
  /** Zero-based UTF-16 code-unit offset within the line. */
  readonly character: number
}

/** A zero-based UTF-16 half-open range `[start, end)`. */
export interface LspRange {
  readonly start: LspPosition
  readonly end: LspPosition
}

/**
 * A caller's normalized query. The source file selects the language server and project. Consumers
 * supply the workspace root and own timeouts and presentation limits.
 */
export interface LspQueryRequest {
  /** Which semantic query to run. */
  readonly operation: LspOperation
  /** The source file to query (relative to `workspaceRoot` or absolute; the provider canonicalizes). */
  readonly filePath: string
  /** The zero-based UTF-16 cursor position to query at. */
  readonly position: LspPosition
  /** Workspace symbol search text. An omitted or empty query requests the server's unfiltered list. */
  readonly query?: string
  /** The workspace root the provider resolves against and indexes; required, never defaulted. */
  readonly workspaceRoot: string
}

/**
 * A request as a provider receives it: the caller's {@link LspQueryRequest} plus the `languageId`
 * the seam derived from the provider's extension mapping. The language id only synchronizes the
 * transient document; it does not participate in selection.
 */
export interface LspProviderQuery extends LspQueryRequest {
  /** The LSP language id for `filePath`, from this provider's extension mapping. */
  readonly languageId: string
}

/** One resolved location: a document URI and the range within it. */
export interface LspLocation {
  /** The target document URI (`file:` or otherwise), verbatim from the server. */
  readonly uri: string
  /** The range within the target document. */
  readonly range: LspRange
}

/** Normalized hover content, or `null` for no hover at the position. */
export interface LspHover {
  /** The normalized hover text (markdown or plaintext, provider-joined). */
  readonly contents: string
  /** The range the hover applies to, when the server supplied one. */
  readonly range?: LspRange
}

/** One symbol of a document outline; `depth` is the nesting level (0 = top level). */
export interface LspSymbol {
  /** The symbol name. */
  readonly name: string
  /** The LSP `SymbolKind` name (e.g. `Class`, `Method`), or `Unknown`. */
  readonly kind: string
  /** The symbol's full range. */
  readonly range: LspRange
  /** Nesting level in the outline. */
  readonly depth: number
  /** Extra detail such as a signature, when the server supplied one. */
  readonly detail?: string
}

/** A cross-file symbol with the location supplied by its language server. */
export interface LspLocatedSymbol extends LspLocation {
  readonly name: string
  /** LSP symbol kind such as Function or Method. */
  readonly kind: string
}

/** A direct call from a caller to a callee. The endpoint ranges select their names. */
export interface LspCall {
  readonly from: LspLocatedSymbol
  readonly to: LspLocatedSymbol
  /** Call site ranges in the caller's document, as reported by the server. */
  readonly fromRanges: readonly LspRange[]
}

/** Severity of an {@link LspDiagnostic}. */
export type LspSeverity = 'error' | 'warning' | 'information' | 'hint'

/** One server-reported problem in a document. */
export interface LspDiagnostic {
  readonly range: LspRange
  readonly severity: LspSeverity
  readonly message: string
  /** The reporting tool (e.g. `ts`), when supplied. */
  readonly source?: string
  /** The diagnostic code, stringified, when supplied. */
  readonly code?: string
}

/**
 * Normalized read-only results. Cross-file results carry `resolvedWorkspaceUri`, the provider's
 * canonical workspace `file:` URI for rendering locations relative to the same workspace.
 */
export type LspQueryResult =
  | { readonly kind: 'locations'; readonly locations: readonly LspLocation[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'hover'; readonly hover: LspHover | null }
  | { readonly kind: 'symbols'; readonly symbols: readonly LspSymbol[] }
  | { readonly kind: 'workspaceSymbols'; readonly symbols: readonly LspLocatedSymbol[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'calls'; readonly calls: readonly LspCall[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'diagnostics'; readonly diagnostics: readonly LspDiagnostic[] }

/**
 * A language-server backend registered on `ctx.lsp`. Each provider owns a stable {@link
 * LspProviderId} and an extension-to-language-id map (lowercase, leading-dot keys).
 * `findReferences` always includes declarations — the provider enforces this internally; callers
 * get no flag.
 */
export interface LspProvider {
  /** Stable provider identity, reserved atomically with the extension mappings. */
  readonly id: LspProviderId
  /** Lowercase leading-dot extension → LSP language id (e.g. `{ '.ts': 'typescript' }`). */
  readonly extensionToLanguage: Readonly<Record<string, string>>
  /**
   * Run one query. The seam has already selected this provider and derived `languageId`.
   * @param request - the resolved provider query (caller request + derived language id).
   * @param signal - optional cancellation; the provider stops its own work when it aborts.
   * @returns the normalized, closed-union result.
   */
  query(request: LspProviderQuery, signal?: AbortSignal): Promise<LspQueryResult>
  /** Build candidates from current editor buffers when the provider supports editing. */
  edit?(request: LspEditRequest, signal?: AbortSignal): Promise<LspEditResult>
}

/**
 * The LSP capability seam (`ctx.lsp`). Owns provider registration/selection and normalized query
 * execution. Providers implement the semantic operations without exposing protocol commands.
 */
export interface LspService {
  /**
   * Register a provider, atomically reserving its id and every normalized extension. Any conflict
   * or invalid input publishes nothing and throws `LspError`; the returned disposer releases all
   * reservations. Disposed with the calling fiber.
   * @param provider - the backend to register.
   * @returns a synchronous disposer releasing the id and all extension reservations.
   */
  registerProvider(provider: LspProvider): () => void
  /**
   * Select a provider by the file's extension and run one query. Selection is per-query and
   * order-independent; no match throws `LspError` `LSP_UNAVAILABLE`.
   * @param request - the normalized query.
   * @param signal - optional cancellation forwarded to the selected provider.
   * @returns the normalized, closed-union result.
   */
  query(request: LspQueryRequest, signal?: AbortSignal): Promise<LspQueryResult>
  /** Route an IDE gesture and synchronize buffers owned by its provider.
   * @param request - active path, working text and requested gesture.
   * @param signal - optional cancellation.
   * @returns complete, unapplied choices.
   */
  edit(request: LspEditRequest, signal?: AbortSignal): Promise<LspEditResult>
}
