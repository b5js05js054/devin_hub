/** Jupyter v4 cell edits on JSON text. Unedited values keep their original encoding. */
import { randomUUID } from 'node:crypto'
import { applyEdits, findNodeAtLocation, modify, parseTree, type Node, type ParseError } from 'jsonc-parser'
import { FsError } from '@deepseek-ai/dsh-fs'
import { ToolArgsError } from '@deepseek-ai/dsh-tools'

/** Model-supplied cell selector and operation. */
export interface CellEdit {
  edit_mode: 'replace' | 'insert' | 'delete'
  cell_index?: number
  cell_id?: string
  cell_type?: 'code' | 'markdown'
  new_source?: string
}

type Operation =
  | { mode: 'insert'; source: string; type: 'code' | 'markdown' }
  | { mode: 'replace'; source: string; type?: 'code' | 'markdown' }
  | { mode: 'delete' }

type CellChange = { text: string; cell_index: number; cell_id?: string }

interface NotebookCell {
  offset: number
  length: number
  type: string
  sourceIsArray: boolean
  id?: string
  node: Node
}

/** Check model arguments before requesting approval or reading the file.
 * @param args - schema-validated tool arguments.
 * @returns a cell operation with all required fields.
 */
export function cellOperation(args: CellEdit): Operation {
  if ((args.cell_id === undefined) === (args.cell_index === undefined)) throw new ToolArgsError(['supply exactly one of cell_id and cell_index'])
  if (args.cell_index !== undefined && (!Number.isSafeInteger(args.cell_index) || args.cell_index < 0)) throw new ToolArgsError(['cell_index must be a nonnegative integer'])
  if (args.edit_mode === 'delete') {
    if (args.new_source !== undefined || args.cell_type !== undefined) throw new ToolArgsError(['omit new_source and cell_type for delete'])
    return { mode: 'delete' }
  }
  if (args.new_source === undefined) throw new ToolArgsError([`${args.edit_mode} requires new_source (use an empty string for empty source)`])
  if (args.edit_mode === 'insert') {
    if (args.cell_type === undefined) throw new ToolArgsError(['insert requires cell_type'])
    return { mode: 'insert', source: args.new_source, type: args.cell_type }
  }
  return { mode: 'replace', source: args.new_source, ...args.cell_type !== undefined ? { type: args.cell_type } : {} }
}

/** Reject ambiguous JSON property paths, including escaped spellings of the same key. */
function rejectDuplicateKeys(node: Node): void {
  if (node.type === 'object') {
    const names = new Set<string>()
    for (const property of node.children ?? []) {
      // In a valid JSON tree every property has a string key node followed by its value node.
      const [keyNode, value] = property.children as [Node, Node]
      const key = keyNode.value as string
      if (names.has(key)) throw new Error(`Notebook contains duplicate JSON property ${JSON.stringify(key)}. Remove the duplicate before editing.`)
      names.add(key)
      rejectDuplicateKeys(value)
    }
  } else if (node.type === 'array') {
    for (const item of node.children ?? []) rejectDuplicateKeys(item)
  }
}

/** Parse strict v4 JSON and shared cell identities without interpreting stored outputs.
 * @param text - complete notebook text bounded by the caller.
 * @returns validated cell nodes, unique ids, and notebook minor version.
 */
export function parseNotebook(text: string) {
  const errors: ParseError[] = []
  const root = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false })
  if (!root || errors.length) throw new Error('Expected a Jupyter .ipynb file containing valid JSON.')
  rejectDuplicateKeys(root)
  const cells = findNodeAtLocation(root, ['cells'])
  const minor: unknown = findNodeAtLocation(root, ['nbformat_minor'])?.value
  if (findNodeAtLocation(root, ['nbformat'])?.value !== 4 || typeof minor !== 'number' || !Number.isSafeInteger(minor) || minor < 0 || cells?.type !== 'array' || findNodeAtLocation(root, ['metadata'])?.type !== 'object') {
    throw new Error('Expected a Jupyter nbformat 4 notebook with nbformat_minor, metadata, and a cells array.')
  }
  const ids = new Map<string, number>()
  const items = (cells.children ?? []).map((node, index): NotebookCell => {
    const type: unknown = findNodeAtLocation(node, ['cell_type'])?.value
    const source = findNodeAtLocation(node, ['source'])
    if (node.type !== 'object' || typeof type !== 'string' || findNodeAtLocation(node, ['metadata'])?.type !== 'object'
      || !(source?.type === 'string' || source?.type === 'array' && source.children?.every(line => line.type === 'string'))) {
      throw new Error(`Invalid notebook cell at index ${index}. Expected cell_type, metadata, and text source.`)
    }
    const cell = { type, sourceIsArray: source.type === 'array', offset: node.offset, length: node.length, node }
    const idNode = findNodeAtLocation(node, ['id'])
    if (idNode === undefined && minor < 5) return cell
    const id: unknown = idNode?.value
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/u.test(id)) {
      throw new Error(`Invalid or missing cell id at index ${index}. Use 1–64 letters, digits, hyphens, or underscores.`)
    }
    if (ids.has(id)) throw new Error(`Duplicate notebook cell id ${JSON.stringify(id)}. Assign unique cell ids before editing.`)
    ids.set(id, index)
    return { ...cell, id }
  })
  return { items, ids, minor }
}

function sourceLines(source: string): string[] {
  return source.match(/[^\n]*\n|[^\n]+$/g) ?? []
}

/** Modify properties only within the selected cell to retain metadata literals and formatting. */
function replaceCell(text: string, cell: NotebookCell, op: Extract<Operation, { mode: 'replace' }>): string {
  const oldType = cell.type
  const type = op.type ?? oldType
  let result = text.slice(cell.offset, cell.offset + cell.length)
  const setField = (name: string, value: string | string[] | null | undefined) => {
    result = applyEdits(result, modify(result, [name], value, {}))
  }
  setField('source', cell.sourceIsArray ? sourceLines(op.source) : op.source)
  if (type !== oldType) setField('cell_type', type)
  if (type === 'code') {
    if (oldType === 'markdown') setField('attachments', undefined)
    setField('outputs', [])
    setField('execution_count', null)
  } else if (oldType === 'code') {
    setField('outputs', undefined)
    setField('execution_count', undefined)
  }
  return text.slice(0, cell.offset) + result + text.slice(cell.offset + cell.length)
}

function missingCell(): FsError {
  return new FsError('No cell matches this selector. Read the notebook and check the cell index or id.', 'FS_EDIT_NOT_FOUND')
}

/**
 * Apply one cell edit without executing source or serializing unrelated values.
 * @param text - full UTF-8 notebook text as read from the filesystem.
 * @param selector - exactly one existing cell id or zero-based index.
 * @param op - validated cell operation.
 * @returns new notebook text and affected cell identity.
 */
export function editNotebook(text: string, selector: Pick<CellEdit, 'cell_id' | 'cell_index'>, op: Operation): CellChange {
  const { items, ids, minor } = parseNotebook(text)
  const index = (selector.cell_id === undefined ? selector.cell_index : ids.get(selector.cell_id)) ?? -1
  if (op.mode === 'insert') {
    if (index < 0 || index > items.length) throw missingCell()
    let id: string | undefined
    if (minor >= 5) {
      do { id = randomUUID() } while (ids.has(id))
    }
    const cell = { cell_type: op.type, ...id === undefined ? {} : { id }, metadata: {}, source: sourceLines(op.source), ...op.type === 'code' ? { execution_count: null, outputs: [] } : {} }
    const next = applyEdits(text, modify(text, ['cells', index], cell, { isArrayInsertion: true }))
    return { text: next, cell_index: index, ...id === undefined ? {} : { cell_id: id } }
  }
  const cell = items[index]
  if (cell === undefined) throw missingCell()
  const { type, id } = cell
  if (type !== 'code' && type !== 'markdown') throw new Error(`Cell ${index} has unsupported type ${JSON.stringify(type)}. Select a code or Markdown cell.`)
  let next: string
  if (op.mode === 'delete') {
    const following = items[index + 1]
    const previous = items[index - 1]
    // Include exactly one adjacent comma, including when the last cell touches the closing bracket.
    const start = !following && previous ? previous.offset + previous.length : cell.offset
    const end = following?.offset ?? cell.offset + cell.length
    next = text.slice(0, start) + text.slice(end)
  } else {
    next = replaceCell(text, cell, op)
  }
  return { text: next, cell_index: index, ...id === undefined ? {} : { cell_id: id } }
}
