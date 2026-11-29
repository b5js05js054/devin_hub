# LSP navigation

English | [中文](lsp.zh.md)

The LSP seam — a [capability seam](../glossary.md#capability-seam) exposing semantic code navigation on one `ctx.lsp` service, split across packages: Service Definition ([dsh-lsp](../../packages/lsp/lsp), `ctx.lsp` + the provider registry), a generic Service Provider ([dsh-lsp-stdio](../../packages/lsp/lsp-stdio), a configured stdio language-server host), and Consumer ([dsh-tool-lsp](../../packages/lsp/tool-lsp), the `lsp` tool schema). LSP is **one optional capability**, not part of the agent-loop spine — so its vocabulary lives here, not in [core.md](core.md). A provider swap does not change how the model asks for navigation.

Source: [`packages/lsp/lsp/src/types.ts`](../../packages/lsp/lsp/src/types.ts)

## Operations and coordinates

`documentSymbol` and `diagnostics` describe the source file. `workspaceSymbol` searches the project containing that file. All three ignore the cursor. The other operations use the cursor to select a symbol, including `incomingCalls` for its direct callers and `outgoingCalls` for its direct callees. The service uses zero-based UTF-16 coordinates. The tool accepts and displays one-based coordinates.

```ts type-equiv
/**
 * Read-only queries routed by source file extension. Document outlines, diagnostics and workspace
 * symbol searches ignore the cursor position.
 */
type LspOperation = 'goToDefinition' | 'findReferences' | 'goToImplementation' | 'hover' | 'documentSymbol' | 'diagnostics' | 'workspaceSymbol' | 'incomingCalls' | 'outgoingCalls'
```

```ts type-equiv
/** A zero-based UTF-16 cursor coordinate, matching the LSP wire convention. */
interface LspPosition {
  /** Zero-based line. */
  readonly line: number
  /** Zero-based UTF-16 code-unit offset within the line. */
  readonly character: number
}
```

```ts type-equiv
/** A zero-based UTF-16 half-open range `[start, end)`. */
interface LspRange {
  readonly start: LspPosition
  readonly end: LspPosition
}
```

## Request

The caller supplies the workspace root and file. The file extension selects the provider. The provider's registration supplies the `languageId` used to synchronize the open document. For `workspaceSymbol`, omit `query` or pass an empty string to request all symbols the server offers.

```ts type-equiv
/**
 * A caller's normalized query. The source file selects the language server and project. Consumers
 * supply the workspace root and own timeouts and presentation limits.
 */
interface LspQueryRequest {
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
```

```ts type-equiv
/**
 * A request as a provider receives it: the caller's {@link LspQueryRequest} plus the `languageId`
 * the seam derived from the provider's extension mapping. The language id only synchronizes the
 * transient document; it does not participate in selection.
 */
interface LspProviderQuery extends LspQueryRequest {
  /** The LSP language id for `filePath`, from this provider's extension mapping. */
  readonly languageId: string
}
```

## Result

Switch on `kind` to distinguish location lists, hover text, document outlines, diagnostics, workspace symbols and direct calls. `findReferences` includes the declaration. Both call directions return `from` (caller), `to` (callee), and `fromRanges` (call sites in the caller's document). The `locations`, `workspaceSymbols` and `calls` results carry the provider's canonical `resolvedWorkspaceUri` for rendering workspace-relative locations.

```ts type-equiv
/** One resolved location: a document URI and the range within it. */
interface LspLocation {
  /** The target document URI (`file:` or otherwise), verbatim from the server. */
  readonly uri: string
  /** The range within the target document. */
  readonly range: LspRange
}
```

```ts type-equiv
/** Normalized hover content, or `null` for no hover at the position. */
interface LspHover {
  /** The normalized hover text (markdown or plaintext, provider-joined). */
  readonly contents: string
  /** The range the hover applies to, when the server supplied one. */
  readonly range?: LspRange
}
```

```ts type-equiv
/** One symbol of a document outline; `depth` is the nesting level (0 = top level). */
interface LspSymbol {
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
```

```ts type-equiv
/** A cross-file symbol with the location supplied by its language server. */
interface LspLocatedSymbol extends LspLocation {
  readonly name: string
  /** LSP symbol kind such as Function or Method. */
  readonly kind: string
}
```

```ts type-equiv
/** A direct call from a caller to a callee. The endpoint ranges select their names. */
interface LspCall {
  readonly from: LspLocatedSymbol
  readonly to: LspLocatedSymbol
  /** Call site ranges in the caller's document, as reported by the server. */
  readonly fromRanges: readonly LspRange[]
}
```

```ts type-equiv
/** Severity of an {@link LspDiagnostic}. */
type LspSeverity = 'error' | 'warning' | 'information' | 'hint'
```

```ts type-equiv
/** One server-reported problem in a document. */
interface LspDiagnostic {
  readonly range: LspRange
  readonly severity: LspSeverity
  readonly message: string
  /** The reporting tool (e.g. `ts`), when supplied. */
  readonly source?: string
  /** The diagnostic code, stringified, when supplied. */
  readonly code?: string
}
```

```ts type-equiv
/**
 * Normalized read-only results. Cross-file results carry `resolvedWorkspaceUri`, the provider's
 * canonical workspace `file:` URI for rendering locations relative to the same workspace.
 */
type LspQueryResult =
  | { readonly kind: 'locations'; readonly locations: readonly LspLocation[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'hover'; readonly hover: LspHover | null }
  | { readonly kind: 'symbols'; readonly symbols: readonly LspSymbol[] }
  | { readonly kind: 'workspaceSymbols'; readonly symbols: readonly LspLocatedSymbol[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'calls'; readonly calls: readonly LspCall[]; readonly resolvedWorkspaceUri: string }
  | { readonly kind: 'diagnostics'; readonly diagnostics: readonly LspDiagnostic[] }
```

## Provider and service

A provider owns a stable branded `id` and an exclusive lowercase leading-dot extension map. `registerProvider` reserves the id and every extension atomically — an invalid or conflicting registration publishes nothing — and its disposer releases all reservations. Selection is per query and order-independent; no match throws `LspError` `LSP_UNAVAILABLE`. The seam exposes no protocol types, process/document controls, or generic JSON-RPC escape hatch.

```ts type-equiv
/**
 * A language-server backend registered on `ctx.lsp`. Each provider owns a stable {@link
 * LspProviderId} and an extension-to-language-id map (lowercase, leading-dot keys).
 * `findReferences` always includes declarations — the provider enforces this internally; callers
 * get no flag.
 */
interface LspProvider {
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
}
```

```ts type-equiv
/**
 * The LSP capability seam (`ctx.lsp`). Owns provider registration/selection and normalized query
 * execution. Providers implement the semantic operations without exposing protocol commands.
 */
interface LspService {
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
}
```

`LspProviderId` is the seam's branded id (`Branded<'LspProviderId'>` from [dsh-brand](../../packages/util/brand)); `LspError` extends `HarnessError` with stable codes such as `LSP_INVALID_PROVIDER`, `LSP_CONFLICT`, `LSP_UNAVAILABLE`, `LSP_DISPOSED`, `LSP_UNSUPPORTED_OPERATION`, and `LSP_MALFORMED_RESPONSE`, which callers route on instead of parsing `message`.

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

<a id="ctxlsp--lspservice"></a>

### `ctx.lsp` — `LspService`

The LSP capability seam (`ctx.lsp`). Owns provider registration/selection and normalized query execution. Providers implement the semantic operations without exposing protocol commands.

```ts cordis-catalog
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
```

Source: [`packages/lsp/lsp/src/types.ts`](../../packages/lsp/lsp/src/types.ts)
<!-- END GENERATED cordis-surface -->
