/**
 * Pure protocol translation for the local host: what the server's capabilities allow, and how its
 * `Location`/`LocationLink`/`Hover` payloads normalize into the seam's closed result unions. No I/O
 * or process state — every function here is a pure transform, which the fake-stdio tests pin exactly.
 * @module @deepseek-ai/dsh-lsp-stdio/translate
 */

import type {
  LspCall,
  LspDiagnostic,
  LspSymbol,
  LspHover,
  LspLocation,
  LspLocatedSymbol,
  LspOperation,
  LspRange,
} from '@deepseek-ai/dsh-lsp'
import { LspError } from '@deepseek-ai/dsh-lsp'
import { assertNever } from '@deepseek-ai/dsh-util-values'
import type {
  WireHover,
  WireLocation,
  WireLocationLink,
  WireMarkedString,
  WireProviderCapability,
  WireRange,
  WireServerCapabilities,
  WireTextDocumentSyncKind,
} from './protocol.ts'

/**
 * The LSP request method for each operation.
 * @param operation - the LSP operation to map.
 * @returns the LSP request method name.
 */
export function requestMethod(operation: LspOperation): string {
  switch (operation) {
    case 'goToDefinition': return 'textDocument/definition'
    case 'findReferences': return 'textDocument/references'
    case 'goToImplementation': return 'textDocument/implementation'
    case 'hover': return 'textDocument/hover'
    case 'incomingCalls': return 'callHierarchy/incomingCalls'
    case 'outgoingCalls': return 'callHierarchy/outgoingCalls'
    case 'workspaceSymbol': return 'workspace/symbol'
    case 'documentSymbol': return 'textDocument/documentSymbol'
    case 'diagnostics': return 'textDocument/diagnostic'
    /* v8 ignore next -- exhaustive over the closed LspOperation union; unreachable. */
    default: return assertNever(operation, 'requestMethod')
  }
}

/** The `ServerCapabilities` provider field backing each operation. */
function capabilityValue(capabilities: WireServerCapabilities, operation: LspOperation): WireProviderCapability {
  switch (operation) {
    case 'goToDefinition': return capabilities.definitionProvider
    case 'findReferences': return capabilities.referencesProvider
    case 'goToImplementation': return capabilities.implementationProvider
    case 'hover': return capabilities.hoverProvider
    case 'incomingCalls':
    case 'outgoingCalls': return capabilities.callHierarchyProvider
    case 'workspaceSymbol': return capabilities.workspaceSymbolProvider
    case 'documentSymbol': return capabilities.documentSymbolProvider
    case 'diagnostics': return capabilities.diagnosticProvider
    /* v8 ignore next -- exhaustive over the closed LspOperation union; unreachable. */
    default: return assertNever(operation, 'capabilityValue')
  }
}

/** A provider capability is present when the server sent `true` or an options object (not `false`/absent). */
function supportsCapability(value: WireProviderCapability): boolean {
  if (value === undefined) return false
  if (typeof value === 'boolean') return value
  return true
}

/**
 * Whether the server advertises the requested operation.
 * @param capabilities - the server's `initialize` capabilities.
 * @param operation - the LSP operation to check.
 * @returns true when the corresponding provider capability is present.
 */
export function supportsOperation(capabilities: WireServerCapabilities, operation: LspOperation): boolean {
  return supportsCapability(capabilityValue(capabilities, operation))
}

/**
 * Whether a `textDocumentSync` value permits the transient `didOpen`/`didClose` this host relies on.
 * The legacy enum form implies open/close for `Full`/`Incremental`; the options form requires an
 * explicit `openClose: true`, because the protocol defaults an omitted `openClose` to false.
 * @param sync - the server's advertised `textDocumentSync` capability.
 * @returns true when transient open/close is supported.
 */
export function supportsTransientOpen(sync: WireServerCapabilities['textDocumentSync']): boolean {
  if (sync === undefined) return false
  if (typeof sync === 'number') return isOpenCloseKind(sync)
  return sync.openClose === true
}

/** Legacy enum: `Full` (1) or `Incremental` (2) imply open/close support; `None` (0) does not. */
function isOpenCloseKind(kind: WireTextDocumentSyncKind): boolean {
  return kind === 1 || kind === 2
}

/**
 * Normalize the negotiated position encoding. An omitted encoding defaults to `utf-16`; any value
 * other than `utf-16` is a protocol error this host does not support.
 * @param encoding - the server's advertised `positionEncoding`, if any.
 * @returns the string `'utf-16'`.
 * @throws Error for any non-`utf-16` encoding.
 */
export function negotiatePositionEncoding(encoding: string | undefined): 'utf-16' {
  if (encoding === undefined || encoding === 'utf-16') return 'utf-16'
  throw new Error(`server negotiated unsupported position encoding "${encoding}"; this host requires utf-16`)
}

/** Convert a wire range to the seam's range (structurally identical, but re-shaped as `readonly`). */
function toRange(range: WireRange): LspRange {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character },
  }
}

/** Whether a record is a `LocationLink` (has `targetUri` + `targetSelectionRange`). */
function isLocationLink(value: Record<string, unknown>): boolean {
  return typeof value.targetUri === 'string' && isRange(value.targetSelectionRange)
}

/** Whether a record is a `Location` (has string `uri` + a range). */
function isLocation(value: Record<string, unknown>): boolean {
  return typeof value.uri === 'string' && isRange(value.range)
}

/** Structural range guard used by both location shapes. */
function isRange(value: unknown): value is WireRange {
  if (value === null || typeof value !== 'object') return false
  const range = value as Record<string, unknown>
  return isPosition(range.start) && isPosition(range.end)
}

/** Structural position guard. */
function isPosition(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return false
  const position = value as Record<string, unknown>
  return isProtocolCoordinate(position.line) && isProtocolCoordinate(position.character)
}

/** Whether a wire coordinate is a valid nonnegative integer. */
function isProtocolCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

/**
 * Normalize a navigation result (`Location`, `Location[]`, `LocationLink[]`, or `null`) to the seam's
 * locations. `Location` maps directly; `LocationLink` maps `targetUri` + `targetSelectionRange`.
 * @param payload - the raw `textDocument/definition|references|implementation` result.
 * @returns the normalized locations (empty for `null`/`[]`).
 * @throws Error when an element is neither a `Location` nor a `LocationLink`.
 */
export function normalizeLocations(payload: unknown): LspLocation[] {
  if (payload === null) return []
  if (payload === undefined) throw malformedResponse('LSP navigation result was missing')
  const elements = Array.isArray(payload) ? payload : [payload]
  const locations: LspLocation[] = []
  for (const element of elements) {
    if (element === null || typeof element !== 'object') {
      throw malformedResponse('LSP navigation result contained a non-object entry')
    }
    const record = element as Record<string, unknown>
    if (isLocationLink(record)) {
      const link = record as unknown as WireLocationLink
      locations.push({ uri: link.targetUri, range: toRange(link.targetSelectionRange) })
    } else if (isLocation(record)) {
      const location = record as unknown as WireLocation
      locations.push({ uri: location.uri, range: toRange(location.range) })
    } else {
      throw malformedResponse('LSP navigation result contained neither a Location nor a LocationLink')
    }
  }
  return locations
}

/** Render one `MarkedString` (string form verbatim; object form as a language-tagged fenced block). */
function renderMarkedString(value: WireMarkedString): string {
  if (typeof value === 'string') return value
  return `\`\`\`${value.language}\n${value.value}\n\`\`\``
}

/**
 * Normalize a `Hover` (or `null`) to the seam's hover. `MarkupContent` uses its `value`; a string
 * `MarkedString` is verbatim; a language-tagged `MarkedString` becomes a fenced code block; an array
 * joins its rendered parts with one blank line. The model-facing tool owns the complete result cap.
 * @param payload - the raw `textDocument/hover` result.
 * @returns the normalized hover, or `null` when there is no content.
 * @throws Error when the payload is a non-null, non-object, or structurally invalid hover.
 */
export function normalizeHover(payload: unknown): LspHover | null {
  if (payload === null) return null
  if (payload === undefined) throw malformedResponse('LSP hover result was missing')
  if (typeof payload !== 'object') throw malformedResponse('LSP hover result was not an object')
  const hover = payload as WireHover
  const contents = renderHoverContents(hover.contents)
  if (contents === '') return null
  const range = hover.range
  if (range === undefined) return { contents }
  if (!isRange(range)) throw malformedResponse('LSP hover result contained a malformed range')
  return { contents, range: toRange(range) }
}

const SYMBOL_KINDS = [
  'File', 'Module', 'Namespace', 'Package', 'Class', 'Method', 'Property', 'Field', 'Constructor', 'Enum',
  'Interface', 'Function', 'Variable', 'Constant', 'String', 'Number', 'Boolean', 'Array', 'Object', 'Key',
  'Null', 'EnumMember', 'Struct', 'Event', 'Operator', 'TypeParameter',
] as const

/**
 * Extract named locations from a workspace symbol response with resolved ranges.
 * @param payload - the `workspace/symbol` result from a server advertising this capability.
 * @returns named locations, empty for `null` or an empty array.
 */
export function normalizeWorkspaceSymbols(payload: unknown): LspLocatedSymbol[] {
  if (payload === null) return []
  if (!Array.isArray(payload)) throw malformedResponse('workspace/symbol result was not an array')
  return payload.map((item: unknown) => {
    const symbol = item as Record<string, unknown> | null
    const location = symbol?.location as Partial<WireLocation> | undefined
    if (typeof symbol?.name !== 'string' || typeof symbol.kind !== 'number' ||
        typeof location?.uri !== 'string' || !isRange(location.range)) {
      throw malformedResponse('workspace/symbol entry requires a name, kind, URI and range')
    }
    return { name: symbol.name, kind: SYMBOL_KINDS[symbol.kind - 1] ?? 'Unknown', uri: location.uri, range: toRange(location.range) }
  })
}

function hierarchySymbol(item: unknown, method: string): LspLocatedSymbol {
  const record = item as Record<string, unknown> | null
  if (typeof record?.name !== 'string' || typeof record.kind !== 'number' || typeof record.uri !== 'string' ||
      !isRange(record.range) || !isRange(record.selectionRange)) {
    throw malformedResponse(`${method} requires call hierarchy items with a name, kind, URI, range and selectionRange`)
  }
  return { name: record.name, kind: SYMBOL_KINDS[record.kind - 1] ?? 'Unknown', uri: record.uri, range: toRange(record.selectionRange) }
}

/**
 * Validate each selected symbol and retain the complete item for server follow-up requests.
 * @param payload - the server's `textDocument/prepareCallHierarchy` result.
 * @returns the selected symbols and their original items, including opaque server data needed for follow-up requests.
 */
export function preparedHierarchyItems(payload: unknown): { item: unknown; symbol: LspLocatedSymbol }[] {
  if (payload === null) return []
  if (!Array.isArray(payload)) throw malformedResponse('textDocument/prepareCallHierarchy result was not an array')
  return payload.map((item: unknown) => ({ item, symbol: hierarchySymbol(item, 'textDocument/prepareCallHierarchy') }))
}

/**
 * Normalize both hierarchy directions to caller-to-callee edges in server order.
 * @param operation - which side of the selected symbol the server was asked for.
 * @param selected - the symbol returned by preparation.
 * @param payload - the server's incoming or outgoing calls for that symbol.
 * @returns direct caller-to-callee relationships with call sites in the caller document.
 */
export function normalizeCalls(operation: 'incomingCalls' | 'outgoingCalls', selected: LspLocatedSymbol, payload: unknown): LspCall[] {
  if (payload === null) return []
  const method = requestMethod(operation)
  if (!Array.isArray(payload)) throw malformedResponse(`${method} result was not an array`)
  return payload.map((item: unknown) => {
    const call = item as Record<string, unknown> | null
    if (!Array.isArray(call?.fromRanges) || !call.fromRanges.every(isRange)) {
      throw malformedResponse(`${method} requires valid call site ranges in fromRanges`)
    }
    const fromRanges = call.fromRanges.map(toRange)
    return operation === 'incomingCalls'
      ? { from: hierarchySymbol(call.from, method), to: selected, fromRanges }
      : { from: selected, to: hierarchySymbol(call.to, method), fromRanges }
  })
}

/** Normalize a `textDocument/documentSymbol` result (`DocumentSymbol[]` or `SymbolInformation[]`) to a flat, depth-annotated outline. */
export function normalizeDocumentSymbols(payload: unknown): LspSymbol[] {
  if (payload === null) return []
  if (!Array.isArray(payload)) throw malformedResponse('LSP documentSymbol result was not an array')
  const symbols: LspSymbol[] = []
  const walk = (items: readonly unknown[], depth: number): void => {
    for (const item of items) {
      if (item === null || typeof item !== 'object') throw malformedResponse('LSP documentSymbol result contained a non-object entry')
      const record = item as Record<string, unknown>
      const range = isRange(record.range) ? record.range
        : record.location !== null && typeof record.location === 'object' && isRange((record.location as Record<string, unknown>).range)
          ? (record.location as { range: WireRange }).range : undefined
      if (typeof record.name !== 'string' || range === undefined) throw malformedResponse('LSP documentSymbol entry had no name or range')
      const kind = typeof record.kind === 'number' ? SYMBOL_KINDS[record.kind - 1] ?? 'Unknown' : 'Unknown'
      symbols.push({
        name: record.name, kind, range: toRange(range), depth,
        ...typeof record.detail === 'string' && record.detail !== '' ? { detail: record.detail } : {},
      })
      if (Array.isArray(record.children)) walk(record.children, depth + 1)
    }
  }
  walk(payload, 0)
  return symbols
}

const SEVERITIES = ['error', 'warning', 'information', 'hint'] as const

/** Normalize a `textDocument/diagnostic` pull report (`full` or `unchanged`) to diagnostics. */
export function normalizeDiagnostics(payload: unknown): LspDiagnostic[] {
  if (payload === null || payload === undefined || typeof payload !== 'object') throw malformedResponse('LSP diagnostic result was not an object')
  const report = payload as Record<string, unknown>
  if (report.kind === 'unchanged') return []
  if (report.kind !== 'full' || !Array.isArray(report.items)) throw malformedResponse('LSP diagnostic report was neither full nor unchanged')
  return report.items.map((item: unknown): LspDiagnostic => {
    const record = (item ?? {}) as Record<string, unknown>
    if (!isRange(record.range) || typeof record.message !== 'string') throw malformedResponse('LSP diagnostic entry had no range or message')
    const severity = typeof record.severity === 'number' ? SEVERITIES[record.severity - 1] ?? 'error' : 'error'
    return {
      range: toRange(record.range), severity, message: record.message,
      ...typeof record.source === 'string' ? { source: record.source } : {},
      ...typeof record.code === 'string' || typeof record.code === 'number' ? { code: String(record.code) } : {},
    }
  })
}

/** Render the three `Hover.contents` encodings into one string (input is untrusted wire data). */
function renderHoverContents(contents: unknown): string {
  if (contents === null || contents === undefined) {
    throw malformedResponse('LSP hover result had no contents')
  }
  if (typeof contents === 'string') return contents
  if (Array.isArray(contents)) {
    return contents.map((value) => {
      if (isMarkedString(value)) return renderMarkedString(value)
      throw malformedResponse('LSP hover contents contained a malformed MarkedString')
    }).join('\n\n')
  }
  if (typeof contents !== 'object') {
    throw malformedResponse('LSP hover contents were not MarkupContent, MarkedString, or an array')
  }
  const record = contents as Record<string, unknown>
  if (record.kind === 'markdown' || record.kind === 'plaintext') {
    if (typeof record.value !== 'string') {
      throw malformedResponse('LSP hover MarkupContent value was not a string')
    }
    return record.value
  }
  if (typeof record.language === 'string' && typeof record.value === 'string') {
    return renderMarkedString({ language: record.language, value: record.value })
  }
  throw malformedResponse('LSP hover contents were not MarkupContent, MarkedString, or an array')
}

/** Whether an untrusted value is either form of `MarkedString`. */
function isMarkedString(value: unknown): value is WireMarkedString {
  if (typeof value === 'string') return true
  if (value === null || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return typeof record.language === 'string' && typeof record.value === 'string'
}

/** Create the stable structured error used for malformed server result payloads. */
function malformedResponse(message: string): LspError {
  return new LspError(message, 'LSP_MALFORMED_RESPONSE')
}
