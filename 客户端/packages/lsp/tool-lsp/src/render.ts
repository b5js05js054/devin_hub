/**
 * Pure formatting and coordinate conversion for the `lsp` tool: one-based↔zero-based UTF-16 cursor
 * conversion, workspace-grouped location rendering with `file:`-URI resolution, complete-result
 * capping, and UI presentation. No I/O — a UI may call the presenter on live streaming and on
 * replay, so it depends only on the tool arguments.
 * @module @deepseek-ai/dsh-tool-lsp/render
 */

import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type { LspCall, LspDiagnostic, LspHover, LspLocatedSymbol, LspLocation, LspOperation, LspPosition, LspSymbol } from '@deepseek-ai/dsh-lsp'
import { posix, win32 } from 'node:path'
import { fileURLToPath } from 'node:url'

/** The operations the tool exposes, as a runtime tuple for schema enum + validation. */
export const LSP_OPERATIONS: readonly LspOperation[] = ['goToDefinition', 'findReferences', 'goToImplementation', 'hover', 'documentSymbol', 'diagnostics', 'workspaceSymbol', 'incomingCalls', 'outgoingCalls']

/** Operations that act on the whole document and need no cursor position. */
const DOCUMENT_OPERATIONS: readonly LspOperation[] = ['documentSymbol', 'diagnostics']

/** Default cap on rendered locations before an omission marker is appended. */
export const DEFAULT_MAX_LOCATIONS = 100

/** Default cap on the complete rendered tool result, including truncation metadata. */
export const DEFAULT_MAX_RESULT_CHARS = 16_000

/** Validated `lsp` arguments after coordinate checks. */
export interface LspToolInput {
  readonly operation: LspOperation
  readonly filePath: string
  /** Zero-based UTF-16 position converted from the one-based model coordinates. */
  readonly position: LspPosition
  readonly query?: string
}

/** The raw, schema-typed argument shape. */
export interface LspToolArgs {
  readonly operation: string
  readonly file_path: string
  readonly query?: string
  readonly line?: number
  readonly character?: number
}

/**
 * Validate and convert model arguments: `operation` must be a known one; position operations need
 * positive one-based integer `line`/`character`, converted to the seam's zero-based position.
 * Whole-file operations and workspace symbol searches ignore the cursor.
 * @param args - the schema-validated raw arguments.
 * @returns the validated input with a zero-based position.
 * @throws Error when the operation is unknown or a needed coordinate is not a positive integer.
 */
export function parseLspArgs(args: LspToolArgs): LspToolInput {
  if (!isOperation(args.operation)) {
    throw new Error(`operation must be one of ${LSP_OPERATIONS.join(', ')}`)
  }
  if (args.file_path.trim().length === 0) throw new Error('file_path must be a non-empty string')
  if (args.operation === 'workspaceSymbol') {
    return { operation: args.operation, filePath: args.file_path, position: { line: 0, character: 0 }, query: args.query ?? '' }
  }
  if (DOCUMENT_OPERATIONS.includes(args.operation)) {
    return { operation: args.operation, filePath: args.file_path, position: { line: 0, character: 0 } }
  }
  const line = oneBased(args.line, 'line')
  const character = oneBased(args.character, 'character')
  return {
    operation: args.operation,
    filePath: args.file_path,
    // The model counts from 1; the seam (and protocol) count from 0.
    position: { line: line - 1, character: character - 1 },
  }
}

/** Whether a string names a supported operation. */
function isOperation(value: string): value is LspOperation {
  return (LSP_OPERATIONS as readonly string[]).includes(value)
}

/** Validate a one-based coordinate is a positive integer. */
function oneBased(value: number | undefined, name: string): number {
  if (value === undefined || !Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer (one-based)`)
  }
  return value
}

/**
 * Render a locations result grouped by file, converting each zero-based location back to a one-based
 * `path:line:character` entry. A `file:` URI inside the workspace becomes a workspace-relative path;
 * outside it, a URI-derived absolute path; a non-`file:` URI is kept verbatim. Applies `maxLocations` and
 * appends an omission marker when it truncates by count, then applies the complete result cap.
 * @param locations - the seam's locations (possibly empty).
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @param maxLocations - the cap before truncation.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered text; a distinct no-result line when there are none.
 */
export function formatLocations(
  locations: readonly LspLocation[],
  workspaceUri: string,
  maxLocations: number,
  maxResultChars: number,
): string {
  if (locations.length === 0) return boundResult('No results.', maxResultChars, 'locations')
  const shown = locations.slice(0, maxLocations)
  const omitted = locations.length - shown.length
  const grouped = new Map<string, string[]>()
  for (const location of shown) {
    const path = renderUri(location.uri, workspaceUri)
    const line = location.range.start.line + 1
    const character = location.range.start.character + 1
    const entries = grouped.get(path) ?? []
    entries.push(`${path}:${line}:${character}`)
    grouped.set(path, entries)
  }
  const lines: string[] = []
  for (const entries of grouped.values()) lines.push(...entries)
  if (omitted > 0) {
    lines.push(`… ${omitted} more location${omitted === 1 ? '' : 's'} omitted (limit ${maxLocations}).`)
  }
  return boundResult(lines.join('\n'), maxResultChars, 'locations')
}

/**
 * Render a hover result, applying `maxResultChars` last and keeping its marker within the cap.
 * @param hover - the normalized hover, or `null` for no hover.
 * @param maxResultChars - the complete rendered-text cap, including truncation metadata.
 * @returns the rendered hover text; a distinct no-result line for `null`.
 */
export function formatHover(hover: LspHover | null, maxResultChars: number): string {
  const text = hover === null ? 'No hover information.' : hover.contents
  return boundResult(text, maxResultChars, 'hover')
}

/**
 * Render a document outline as indented `Kind name (line N)` rows.
 * @param symbols - the flat, depth-annotated symbols.
 * @param maxResultChars - the complete rendered-text cap.
 * @returns the outline text; a distinct no-result line when empty.
 */
export function formatSymbols(symbols: readonly LspSymbol[], maxResultChars: number): string {
  if (symbols.length === 0) return boundResult('No symbols.', maxResultChars, 'symbols')
  const rows = symbols.map(s => `${'  '.repeat(s.depth)}${s.kind} ${s.name}${s.detail === undefined ? '' : ` ${s.detail}`} (line ${s.range.start.line + 1})`)
  return boundResult(rows.join('\n'), maxResultChars, 'symbols')
}

/**
 * Render diagnostics as `line:character severity [source code] message` rows.
 * @param diagnostics - the server-reported problems.
 * @param maxResultChars - the complete rendered-text cap.
 * @returns the diagnostics text; a distinct clean line when empty.
 */
export function formatDiagnostics(diagnostics: readonly LspDiagnostic[], maxResultChars: number): string {
  if (diagnostics.length === 0) return boundResult('No diagnostics.', maxResultChars, 'diagnostics')
  const rows = diagnostics.map((d) => {
    const tag = [d.source, d.code].filter(part => part !== undefined).join(' ')
    return `${d.range.start.line + 1}:${d.range.start.character + 1} ${d.severity}${tag === '' ? '' : ` [${tag}]`} ${d.message}`
  })
  return boundResult(rows.join('\n'), maxResultChars, 'diagnostics')
}

/**
 * Render workspace symbols with one-based source locations.
 * @param symbols - matching symbols in server order.
 * @param workspaceUri - the provider's canonical workspace URI.
 * @param maxLocations - maximum symbols to display.
 * @param maxResultChars - complete rendered character budget.
 * @returns bounded symbol rows or a no-results message.
 */
export function formatWorkspaceSymbols(
  symbols: readonly LspLocatedSymbol[], workspaceUri: string, maxLocations: number, maxResultChars: number,
): string {
  return formatRows(symbols, 'symbols', maxLocations, maxResultChars, symbol => `${symbol.kind} ${formatEndpoint(symbol, workspaceUri)}`)
}

/**
 * Render caller and callee locations plus the first call site when the server supplies one.
 * @param calls - direct edges with call sites in the caller document.
 * @param workspaceUri - the provider's canonical workspace URI.
 * @param maxLocations - maximum edges to display.
 * @param maxResultChars - complete rendered character budget.
 * @returns one caller-to-callee row per visible edge, with its first reported call site.
 */
export function formatCalls(calls: readonly LspCall[], workspaceUri: string, maxLocations: number, maxResultChars: number): string {
  return formatRows(calls, 'calls', maxLocations, maxResultChars, ({ from, to, fromRanges }) => {
    const edge = `${formatEndpoint(from, workspaceUri)} → ${formatEndpoint(to, workspaceUri)}`
    const first = fromRanges[0]?.start
    if (!first) return edge
    const site = `${renderUri(from.uri, workspaceUri)}:${first.line + 1}:${first.character + 1}`
    return fromRanges.length === 1 ? `${edge}, call at ${site}` : `${edge}, first call at ${site} (${fromRanges.length} sites)`
  })
}

function formatEndpoint(symbol: LspLocatedSymbol, workspaceUri: string): string {
  const { line, character } = symbol.range.start
  return `${symbol.name} (${renderUri(symbol.uri, workspaceUri)}:${line + 1}:${character + 1})`
}

function formatRows<T>(items: readonly T[], label: string, limit: number, maxChars: number, row: (item: T) => string): string {
  const rows = items.slice(0, limit).map(row)
  const omitted = items.length - rows.length
  if (omitted > 0) rows.push(`… ${omitted} more omitted (limit ${limit}).`)
  return boundResult(rows.join('\n') || `No ${label}.`, maxChars, label)
}

/** Bound a complete rendered result, including the truncation notice itself. */
function boundResult(text: string, maxChars: number, label: string): string {
  if (text.length <= maxChars) return text
  const notice = `\n… ${label} truncated (limit ${maxChars} characters).`
  if (notice.length >= maxChars) return notice.slice(0, maxChars)
  return `${text.slice(0, maxChars - notice.length)}${notice}`
}

/**
 * Resolve a location URI without applying the harness host's path rules. A valid `file:` URI becomes
 * workspace-relative when it is under the provider's canonical workspace URI, or a URI-derived
 * absolute path otherwise; malformed and non-`file:` URIs remain verbatim.
 * @param uri - the target URI from the seam.
 * @param workspaceUri - the provider's canonical workspace `file:` URI.
 * @returns the display path or the verbatim URI.
 */
export function renderUri(uri: string, workspaceUri: string): string {
  if (!uri.startsWith('file:')) return uri
  let target: URL
  let workspace: URL
  try {
    target = new URL(uri)
    workspace = new URL(workspaceUri)
  } catch {
    return uri
  }
  if (workspace.protocol !== 'file:') return uri
  // A `file:` URI does not carry its world's OS, so a leading `/X:` segment is
  // read as a Windows drive. A POSIX workspace literally rooted at `/c:/...`
  // would mis-render (display only; edits and reads use the exact URI).
  const drivePath = /^\/[a-z](?::|%3A)/iu
  const windowsWorld = workspace.hostname.length > 0 || drivePath.test(workspace.pathname)
  const targetWindowsWorld = windowsWorld && (target.hostname.length > 0 || drivePath.test(target.pathname))
  const workspacePath = filePath(workspace, windowsWorld)
  const targetPath = filePath(target, targetWindowsWorld)
  if (workspacePath === undefined || targetPath === undefined) return uri
  if (windowsWorld !== targetWindowsWorld) return targetPath
  const path = windowsWorld ? win32 : posix
  const relative = path.relative(workspacePath, targetPath)
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)
  const rendered = relative === '' ? '.' : outside ? targetPath : relative
  return windowsWorld ? rendered.replaceAll('\\', '/') : rendered
}

/** Decode a file URL for its execution world while containing malformed URL failures. */
function filePath(url: URL, windows: boolean): string | undefined {
  try {
    const path = fileURLToPath(url, { windows })
    return path.includes('\0') ? undefined : path
  } catch {
    // `fileURLToPath` rejects malformed escapes, authorities, and encoded path separators.
    return undefined
  }
}

/**
 * UI presentation for a pending `lsp` call. Uses a generic search card; the title carries the
 * operation and one-based cursor, and `locations` focuses the queried line. The shared location
 * shape has no character, so the title preserves the column.
 * @param args - the raw tool arguments.
 * @returns the generic call view.
 */
export function presentLspCall(args: LspToolArgs): GenericCallView {
  if (args.line === undefined || args.character === undefined) {
    return { card: 'generic', kind: 'search', title: `LSP ${args.operation} ${args.file_path}` }
  }
  return {
    card: 'generic',
    kind: 'search',
    title: `LSP ${args.operation} ${args.file_path}:${args.line}:${args.character}`,
    locations: [{ path: args.file_path, line: args.line }],
  }
}
