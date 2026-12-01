/** Bounded historical Jupyter cell reads over the configured filesystem provider. */
import type { Context } from '@deepseek-ai/cordis'
import { FsError } from '@deepseek-ai/dsh-fs'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { findNodeAtLocation, type Node } from 'jsonc-parser'
import { remediateFsError } from './error.ts'
import { notebookReadSchema, notebookWindow, renderNotebook, type StoredCell } from './notebook-read-output.ts'
import { parseNotebook } from './notebook.ts'
import { resolveRegularReadTarget } from './read-target.ts'
import type { ReadToolCaps } from './read.ts'

function invalid(message: string): FsError {
  return new FsError(`Invalid notebook: ${message}`, 'FS_NOT_TEXT')
}

function textParts(node: Node | undefined): string[] {
  if (node?.type === 'string') return [node.value as string]
  if (node?.type === 'array' && (node.children ?? []).every(item => item.type === 'string')) return (node.children ?? []).map(item => item.value as string)
  throw invalid('expected a string or an array of strings for source or stored output text.')
}

function executionCount(node: Node | undefined): number | null {
  if (node?.type === 'null') return null
  const value: unknown = node?.value
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value
  throw invalid('stored execution_count must be null or a nonnegative integer.')
}

function storedOutputs(node: Node, text: string): StoredCell['outputs'] {
  const array = findNodeAtLocation(node, ['outputs'])
  if (array?.type !== 'array') throw invalid('a code cell must have an outputs array.')
  return (array.children ?? []).map((output) => {
    if (output.type !== 'object') throw invalid('stored output must be an object.')
    const type: unknown = findNodeAtLocation(output, ['output_type'])?.value
    if (type === 'stream') {
      const name: unknown = findNodeAtLocation(output, ['name'])?.value
      if (name !== 'stdout' && name !== 'stderr') throw invalid('stream name must be stdout or stderr.')
      return { output_type: type, name, text: textParts(findNodeAtLocation(output, ['text'])), media: [] }
    }
    if (type === 'error') {
      const name: unknown = findNodeAtLocation(output, ['ename'])?.value
      const value: unknown = findNodeAtLocation(output, ['evalue'])?.value
      const traceback = findNodeAtLocation(output, ['traceback'])
      if (typeof name !== 'string' || typeof value !== 'string' || traceback?.type !== 'array') throw invalid('error output requires ename, evalue, and a traceback array.')
      const trace = textParts(traceback)
      return { output_type: type, text: [`${name}: ${value}`, ...trace.flatMap(line => ['\n', line])], media: [] }
    }
    if (type !== 'display_data' && type !== 'execute_result') throw invalid('unsupported stored output_type.')
    const data = findNodeAtLocation(output, ['data'])
    if (data?.type !== 'object' || findNodeAtLocation(output, ['metadata'])?.type !== 'object') throw invalid('rich output requires data and metadata objects.')
    const plain = findNodeAtLocation(data, ['text/plain'])
    const media = (data.children ?? []).flatMap((property) => {
      const [key, value] = property.children as [Node, Node]
      const mime = key.value as string
      if (mime === 'text/plain') return []
      // Count encoded payload bytes without returning or retaining the payload itself.
      const bytes = value.type === 'string' || value.type === 'array' && (value.children ?? []).every(item => item.type === 'string')
        ? textParts(value).reduce((sum, part) => sum + Buffer.byteLength(part), 0)
        : Buffer.byteLength(text.slice(value.offset, value.offset + value.length))
      return [{ mime_type: mime, encoded_bytes: bytes }]
    })
    return {
      output_type: type, text: plain === undefined ? [] : textParts(plain), media,
      ...type === 'execute_result' ? { execution_count: executionCount(findNodeAtLocation(output, ['execution_count'])) } : {},
    }
  })
}

function storedCells(text: string, offset: number, limit: number): { total: number; cells: StoredCell[] } {
  let notebook: ReturnType<typeof parseNotebook>
  try {
    notebook = parseNotebook(text)
  } catch (error) {
    throw invalid(error instanceof Error ? error.message : 'expected valid Jupyter v4 JSON.')
  }
  if (offset > notebook.items.length) throw new FsError('Cell offset is beyond the notebook cell count. Use a smaller zero-based offset.', 'FS_NOT_FOUND')
  const cells: StoredCell[] = []
  for (const [index, cell] of notebook.items.entries()) {
    if (!['code', 'markdown', 'raw'].includes(cell.type)) throw invalid('expected a code, markdown, or raw cell.')
    const count = cell.type === 'code' ? executionCount(findNodeAtLocation(cell.node, ['execution_count'])) : undefined
    const outputs = cell.type === 'code' ? storedOutputs(cell.node, text) : []
    if (index >= offset && index - offset < limit) cells.push({
      cell_index: index, ...cell.id === undefined ? {} : { cell_id: cell.id }, cell_type: cell.type,
      source: textParts(findNodeAtLocation(cell.node, ['source'])), outputs,
      ...count === undefined ? {} : { execution_count: count },
    })
  }
  return { total: notebook.items.length, cells }
}

/** Register a concurrent reader with the same read permission and deployment caps.
 * @param ctx - context owning reversible registrations and filesystem access.
 * @param caps - shared read limits; cells use zero-based rather than line offsets.
 */
export function applyNotebookReadTool(ctx: Context, caps: ReadToolCaps): void {
  ctx.tools.register(defineTool({
    name: 'notebook_read',
    deniedWith: ['read'],
    description: 'Read a bounded cell window from a Jupyter v4 .ipynb notebook, including source, stored execution counts, and historical text/error outputs. Cells are never executed; stored outputs may be stale. Images and other rich data are described, not returned as base64.',
    parameters: {
      file_path: { type: 'string', required: true, description: 'Path to the .ipynb file, resolved by the filesystem backend.' },
      offset: { type: 'integer', description: 'Zero-based first cell to return. Defaults to 0.' },
      limit: { type: 'integer', description: `Maximum cells to return. Defaults to ${caps.limit}; must not exceed ${caps.limit}.` },
    },
    output: {
      schema: notebookReadSchema,
      render: (_args, value) => [{ type: 'text', text: renderNotebook(value) }],
      presentationMeta: (_args, value) => value,
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      if (!args.file_path.trim() || !args.file_path.toLowerCase().endsWith('.ipynb')) throw new ToolArgsError(['file_path must name a non-empty .ipynb file'])
      const offset = args.offset ?? 0
      const limit = args.limit ?? caps.limit
      if (!Number.isSafeInteger(offset) || offset < 0) throw new ToolArgsError(['offset must be a nonnegative safe integer'])
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > caps.limit) throw new ToolArgsError([`limit must be a positive safe integer no greater than ${caps.limit}`])
      const { target, info } = await resolveRegularReadTarget(ctx, exec, args.file_path)
      try {
        // readBytes enforces the cap while acquiring bytes, including unknown or changing sizes.
        const bytes = await ctx.fs.readBytes(target, exec.signal, caps.streamMinSize)
        let text: string
        try {
          text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
        } catch (error) {
          throw invalid(error instanceof Error ? `expected UTF-8 text: ${error.message}` : 'expected UTF-8 text.')
        }
        const stored = storedCells(text, offset, limit)
        const value = notebookWindow(ctx.fs.processPath(target), offset, stored.total, stored.cells, caps)
        const after = await ctx.fs.stat(target, exec.signal)
        if (after?.type !== 'file' || after.version !== info.version) throw new FsError(`cannot read notebook "${target.displayPath}": file changed while it was read`, 'FS_STALE_VERSION')
        if (exec.signal.aborted) throw new FsError('Notebook read was aborted.', 'FS_ABORTED')
        // No await separates version validation and the synchronous observation commit.
        ctx.emit('fs/observed', target, { kind: 'present', version: info.version }, exec)
        return value
      } catch (error) {
        throw remediateFsError(error, target.displayPath)
      }
    },
    presentCall: args => ({ card: 'generic', kind: 'read', title: `Read notebook ${args.file_path}`, locations: [{ path: args.file_path }] }),
  }))
}
