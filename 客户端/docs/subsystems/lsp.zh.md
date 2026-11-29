# LSP 导航

[English](lsp.md) | 中文

LSP seam 是一个[能力 seam](../glossary.zh.md#capability-seam)：它在单一 `ctx.lsp` 服务上公开语义代码导航，并拆分到多个包：Service Definition（[dsh-lsp](../../packages/lsp/lsp)，`ctx.lsp` + 提供方注册表）、通用 Service Provider（[dsh-lsp-stdio](../../packages/lsp/lsp-stdio)，经过配置的 stdio 语言服务器宿主）和 Consumer（[dsh-tool-lsp](../../packages/lsp/tool-lsp)，即 `lsp` 工具 schema）。LSP 是**一项可选能力**，不属于 agent loop（智能体循环）主干，因此其词汇定义在此而非 [core.md](core.zh.md) 中。更换提供方不会改变模型请求导航的方式。

源文件：[`packages/lsp/lsp/src/types.ts`](../../packages/lsp/lsp/src/types.ts)

## 操作与坐标

`documentSymbol` 和 `diagnostics` 检查整个源文件。`workspaceSymbol` 搜索该文件所在的项目。这三项操作均忽略光标。其余操作通过光标选择符号，其中 `incomingCalls` 查找直接调用者，`outgoingCalls` 查找直接被调用者。服务使用从零开始的 UTF-16 坐标。工具接受并显示从 1 开始的坐标。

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

## 请求

调用方提供工作区根目录和文件。文件扩展名决定使用哪个提供方。同步打开的文档时，服务使用该提供方注册的 `languageId`。调用 `workspaceSymbol` 时可省略 `query` 或传入空字符串，以请求服务器提供的全部符号。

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

## 结果

消费方通过 `kind` 区分位置列表、悬停内容、文档大纲、诊断、工作区符号和直接调用关系。`findReferences` 包含声明。两个调用方向均返回 `from`（调用者）、`to`（被调用者）和 `fromRanges`（调用者文档中的调用位置）。`locations`、`workspaceSymbols` 和 `calls` 结果均携带提供方的规范 URI `resolvedWorkspaceUri`，用来显示工作区相对位置。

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

## 提供方与服务

每个提供方拥有一个稳定的品牌化 `id`，以及一份互斥的、小写且以点开头的扩展名映射。`registerProvider` 会原子预留 id 和每个扩展名：注册无效或冲突时不发布任何内容；其 disposer 会释放所有保留项。每次查询独立选择提供方，且选择与顺序无关；没有匹配项时抛出 `LspError` `LSP_UNAVAILABLE`。该 seam 不公开协议类型、进程或文档控制，也不提供通用 JSON-RPC 逃生口。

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

`LspProviderId` 是该 seam 的品牌化 id（来自 [dsh-brand](../../packages/util/brand) 的 `Branded<'LspProviderId'>`）；`LspError` 扩展 `HarnessError`，提供 `LSP_INVALID_PROVIDER`、`LSP_CONFLICT`、`LSP_UNAVAILABLE`、`LSP_DISPOSED`、`LSP_UNSUPPORTED_OPERATION` 和 `LSP_MALFORMED_RESPONSE` 等稳定错误码，调用方应按错误码路由，而不是解析 `message`。

<!-- BEGIN GENERATED cordis-surface (gen-cordis-catalog.ts) — do not edit between markers -->

<a id="cordis-surface"></a>

## Cordis API

Generated from source by `scripts/gen-cordis-catalog.ts` (verified fresh by `pnpm run verify-cordis-catalog` in doc-sync; regenerate with `pnpm run gen-cordis-catalog`) — the language sides differ only in locale-specific paired document paths. Signature blocks use a `ts cordis-catalog` fence and keep the original source JSDoc; dispatch modes are defined in the [primer](../cordis-primer.zh.md#dispatch-modes), and the framework-inherited `ctx` API lives in [cordis-api/inherited.md](../cordis-api/inherited.md).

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
